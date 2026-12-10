import { Router, Request, Response, NextFunction } from 'express';
import { body, query } from 'express-validator';
import { validateRequest } from '../utils/validateRequest';
import { createToken } from '../utils/jwt';
import { pool } from '../db/pool';
import { sendNotification } from '../services/notifications';
import { getTrackingService } from '../services/locationTracking';
import { requireClerkAuth } from '../middleware/clerkAuth';
import { driverRatingCreateSchema } from '../validations/taxi';
import { requireDriverAuth, getDriverIdentity } from '../middleware/driverAuth';
import { createTaxiMissionPayment } from '../services/taxiPayment';

const router = Router();

// Get available vehicles for a client's reservation
router.get('/available-vehicles',
  [
    query('clientId').notEmpty().withMessage('Client ID is required'),
    query('pickupTime').isISO8601().withMessage('Valid pickup time is required'),
    query('pickupLocation').notEmpty().withMessage('Pickup location is required'),
    query('destinationLocation').notEmpty().withMessage('Destination location is required'),
    validateRequest
  ],
  async (req: Request, res: Response) => {
    try {
      const { clientId, pickupTime, pickupLocation, destinationLocation } = req.query;
      
      // Parse pickup time
      const pickupDateTime = new Date(pickupTime as string);
      
      // Get available vehicles (drivers who are available and not on a mission)
      const availableVehicles = await pool.query(
        `SELECT d.id as driver_id, d.first_name, d.last_name, 
                v.brand, v.model, v.year, v.type, v.has_ac, v.has_wifi, 
                v.license_plate, v.photos,
                m.id as current_mission_id
         FROM drivers d
         JOIN vehicles v ON d.id = v.driver_id
         LEFT JOIN missions m ON d.id = m.driver_id AND m.status IN ('pending', 'accepted', 'in_progress')
         WHERE d.status = 'active' 
           AND d.is_available = true 
           AND d.is_online = true
           AND m.id IS NULL
           AND v.is_active = true
         ORDER BY d.created_at ASC`
      );
      
      // Calculate estimated price for each vehicle
      const vehiclesWithPrice = availableVehicles.rows.map(vehicle => {
        // Simple pricing calculation based on distance and time
        // This would be more sophisticated in a real application
        const basePrice = 5000; // Base price in XOF
        const estimatedPrice = basePrice + (Math.random() * 2000); // Add some variance
        
        return {
          ...vehicle,
          estimatedPrice: Math.round(estimatedPrice)
        };
      });
      
      res.json({
        availableVehicles: vehiclesWithPrice,
        pickupTime: pickupDateTime,
        pickupLocation,
        destinationLocation
      });
      
    } catch (error) {
      console.error('Get available vehicles error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }
);

// Get vehicle details
router.get('/vehicle/:vehicleId',
  [
    query('clientId').notEmpty().withMessage('Client ID is required'),
    validateRequest
  ],
  async (req: Request, res: Response) => {
    try {
      const { vehicleId } = req.params;
      const clientId = req.query.clientId as string;
      
      // Get vehicle details
      const vehicleResult = await pool.query(
        `SELECT v.id, v.brand, v.model, v.year, v.type, v.has_ac, v.has_wifi, 
                v.license_plate, v.photos,
                d.id as driver_id, d.first_name, d.last_name, d.phone_number
         FROM vehicles v
         JOIN drivers d ON v.driver_id = d.id
         WHERE v.id = $1 AND v.is_active = true AND d.status = 'active'`,
        [vehicleId]
      );
      
      if (vehicleResult.rows.length === 0) {
        return res.status(404).json({ error: 'Vehicle not found' });
      }
      
      const vehicle = vehicleResult.rows[0];
      
      // Calculate estimated price
      const basePrice = 5000; // Base price in XOF
      const estimatedPrice = basePrice + (Math.random() * 2000);
      
      res.json({
        vehicle,
        estimatedPrice: Math.round(estimatedPrice)
      });
      
    } catch (error) {
      console.error('Get vehicle details error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }
);

// Create taxi mission
router.post('/create-mission',
  [
    body('clientId').notEmpty().withMessage('Client ID is required'),
    body('vehicleId').notEmpty().withMessage('Vehicle ID is required'),
    body('pickupAddress').notEmpty().withMessage('Pickup address is required'),
    body('destinationAddress').notEmpty().withMessage('Destination address is required'),
    body('pickupTime').isISO8601().withMessage('Valid pickup time is required'),
    body('clientPhoneNumber').notEmpty().withMessage('Client phone number is required'),
    body('airport').optional().isString(),
    body('flightNumber').optional().isString(),
    body('arrivalTime').optional().isISO8601(),
    body('pickupLat').optional({ nullable: true }).isFloat({ min: -90, max: 90 }).withMessage('Invalid pickup latitude'),
    body('pickupLng').optional({ nullable: true }).isFloat({ min: -180, max: 180 }).withMessage('Invalid pickup longitude'),
    body('destinationLat').optional({ nullable: true }).isFloat({ min: -90, max: 90 }).withMessage('Invalid destination latitude'),
    body('destinationLng').optional({ nullable: true }).isFloat({ min: -180, max: 180 }).withMessage('Invalid destination longitude'),
    validateRequest
  ],
  async (req: Request, res: Response) => {
    try {
      const {
        clientId,
        vehicleId,
        pickupAddress,
        destinationAddress,
        pickupTime,
        clientPhoneNumber,
        airport,
        flightNumber,
        arrivalTime,
        pickupLat,
        pickupLng,
        destinationLat,
        destinationLng,
        market
      } = req.body;
      
      // Get vehicle and driver details
      const vehicleResult = await pool.query(
        `SELECT v.id, v.brand, v.model, v.year,
                d.id as driver_id, d.first_name, d.last_name, d.device_token, d.market as driver_market
         FROM vehicles v
         JOIN drivers d ON v.driver_id = d.id
         WHERE v.id = $1 AND v.is_active = true AND d.status = 'active'`,
        [vehicleId]
      );
      
      if (vehicleResult.rows.length === 0) {
        return res.status(404).json({ error: 'Vehicle not found' });
      }
      
      const vehicle = vehicleResult.rows[0];
      
      // Calculate price
      const basePrice = 5000; // Base price in XOF
      const estimatedPrice = basePrice + (Math.random() * 2000);
      
      const pickupLatNum = pickupLat != null && pickupLat !== '' ? Number(pickupLat) : null;
      const pickupLngNum = pickupLng != null && pickupLng !== '' ? Number(pickupLng) : null;
      const destinationLatNum = destinationLat != null && destinationLat !== '' ? Number(destinationLat) : null;
      const destinationLngNum = destinationLng != null && destinationLng !== '' ? Number(destinationLng) : null;

      const pickupLocation = { address: pickupAddress, ...(Number.isFinite(pickupLatNum) && Number.isFinite(pickupLngNum) ? { lat: pickupLatNum, lng: pickupLngNum } : {}) };
      const destinationLocation = { address: destinationAddress, ...(Number.isFinite(destinationLatNum) && Number.isFinite(destinationLngNum) ? { lat: destinationLatNum, lng: destinationLngNum } : {}) };

      // Create mission
      const missionMarket = (market || (vehicle as any).driver_market || 'CI').toString().toUpperCase();
      const missionResult = await pool.query(
        `INSERT INTO missions (
          client_id, driver_id, pickup_address, destination_address, 
          pickup_location, destination_location, price, pickup_time,
          client_phone_number, airport, flight_number, arrival_time, status,
          pickup_lat, pickup_lng, destination_lat, destination_lng, market
        ) VALUES (
          $1, $2, $3, $4,
          $5, $6, $7, $8,
          $9, $10, $11, $12, 'pending',
          $13, $14, $15, $16, $17
        ) RETURNING id`,
        [
          clientId,
          vehicle.driver_id,
          pickupAddress,
          destinationAddress,
          JSON.stringify(pickupLocation), // pickup_location
          JSON.stringify(destinationLocation), // destination_location
          estimatedPrice,
          new Date(pickupTime),
          clientPhoneNumber,
          airport,
          flightNumber,
          arrivalTime ? new Date(arrivalTime) : null,
          Number.isFinite(pickupLatNum) ? pickupLatNum : null,
          Number.isFinite(pickupLngNum) ? pickupLngNum : null,
          Number.isFinite(destinationLatNum) ? destinationLatNum : null,
          Number.isFinite(destinationLngNum) ? destinationLngNum : null,
          missionMarket
        ]
      );
      
      const missionId = missionResult.rows[0].id;
      
      // Send notification to driver
      if (vehicle.device_token) {
        await sendNotification(
          vehicle.device_token,
          'Nouvelle Mission',
          `Vous avez une nouvelle mission de ${pickupAddress} à ${destinationAddress}`
        );
      }
      
      // Paiement en ligne de la course (pawaPay, purpose `taxi`) : le client
      // paie le trajet via checkout ; la mission est créditée au paiement réussi.
      let paymentSession: Awaited<ReturnType<typeof createTaxiMissionPayment>> | null = null;
      try {
        paymentSession = await createTaxiMissionPayment({
          missionId,
          amountXof: Math.round(estimatedPrice),
          market: missionMarket,
          clientId: String(clientId),
          description: `Course taxi — ${pickupAddress} → ${destinationAddress}`,
          returnPath: `/${missionMarket.toLowerCase()}/taxi/paiement`,
        });
      } catch (paymentError) {
        console.error('Create taxi mission payment error:', paymentError);
      }
      
      res.json({
        message: 'Mission created successfully',
        missionId,
        estimatedPrice,
        vehicle: {
          id: vehicle.id,
          brand: vehicle.brand,
          model: vehicle.model,
          year: vehicle.year,
          driverName: `${vehicle.first_name} ${vehicle.last_name}`
        },
        ...(paymentSession
          ? { payment: { state: 'checkout' as const, session: paymentSession } }
          : { payment: { state: 'unavailable' as const, reason: 'online_payment_disabled' as const } })
      });
      
    } catch (error) {
      console.error('Create mission error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }
);

// Get client missions
router.get('/client-missions',
  [
    query('clientId').notEmpty().withMessage('Client ID is required'),
    validateRequest
  ],
  async (req: Request, res: Response) => {
    try {
      const clientId = req.query.clientId as string;
      
      const result = await pool.query(
        `SELECT m.id, m.status, m.pickup_address, m.destination_address, m.price, 
               m.is_paid, m.created_at, m.completed_at,
               d.first_name as driver_first_name, d.last_name as driver_last_name,
               v.brand, v.model, v.license_plate
        FROM missions m
        JOIN drivers d ON m.driver_id = d.id
        JOIN vehicles v ON m.driver_id = v.driver_id
        WHERE m.client_id = $1
        ORDER BY m.created_at DESC`,
        [clientId]
      );
      
      res.json({
        missions: result.rows
      });
      
    } catch (error) {
      console.error('Get client missions error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }
);

// Update mission action (arrived / pickup client / go to destination)
router.patch('/missions/:missionId/action',
  requireDriverAuth,
  [
    body('action').isIn(['arrived_at_pickup', 'pickup_client', 'go_to_destination']).withMessage('Valid action is required'),
    validateRequest
  ],
  async (req: Request, res: Response) => {
    try {
      const missionId = String(req.params.missionId);
      const { action } = req.body;
      const driverId = getDriverIdentity(req)!.id;
      
      // Check if mission exists and belongs to the driver
      const missionResult = await pool.query(
        'SELECT id, client_id, status, price, is_paid FROM missions WHERE id = $1 AND driver_id = $2',
        [missionId, driverId]
      );
      
      if (missionResult.rows.length === 0) {
        return res.status(404).json({ error: 'Mission not found or does not belong to this driver' });
      }
      
      const mission = missionResult.rows[0];

      // Update mission status based on action
      let newStatus = mission.status;
      if (action === 'pickup_client') {
        newStatus = 'in_progress';
      } else if (action === 'go_to_destination') {
        newStatus = 'completed';
      } else if (action === 'arrived_at_pickup') {
        // keep current status (accepted/pending) but record the action
        newStatus = mission.status;
      }

      if (action === 'go_to_destination') {
        // Completion is idempotent: only the first transition to completed
        // credits the driver, and only for a trip that was actually paid
        // (PawaPay succeeded before the driver was credited).
        const completion = await pool.query(
          `UPDATE missions
           SET status = 'completed',
               completed_at = COALESCE(completed_at, now()),
               actions = COALESCE(actions, '[]'::jsonb) || $2::jsonb,
               updated_at = now()
           WHERE id = $1 AND status <> 'completed'
           RETURNING price, driver_id`,
          [missionId, JSON.stringify({ action, timestamp: new Date().toISOString() })]
        );

        if (completion.rows.length > 0) {
          const wasPaid = Boolean(mission.is_paid);
          if (wasPaid) {
            const earned = Math.max(0, Math.trunc(Number(completion.rows[0].price ?? mission.price ?? 0)));
            await pool.query(
              'UPDATE drivers SET balance = COALESCE(balance, 0) + $1, is_available = true, updated_at = now() WHERE id = $2',
              [earned, driverId]
            );
          }
        } else {
          // Already completed: still ensure driver is available.
          await pool.query(
            'UPDATE drivers SET is_available = true, updated_at = now() WHERE id = $1',
            [driverId]
          );
        }
      } else {
        // arrived_at_pickup / pickup_client transition (record action, update status when needed)
        await pool.query(
          `UPDATE missions
           SET status = $1,
               actions = COALESCE(actions, '[]'::jsonb) || $2::jsonb,
               updated_at = now()
           WHERE id = $3`,
          [newStatus, JSON.stringify({ action, timestamp: new Date().toISOString() }), missionId]
        );
      }
      
      // Send notification to client
      const clientResult = await pool.query(
        'SELECT id, device_token FROM clients WHERE id = (SELECT client_id FROM missions WHERE id = $1)',
        [missionId]
      );
      
      if (clientResult.rows.length > 0 && clientResult.rows[0].device_token) {
        let notificationTitle = '';
        let notificationBody = '';
        
        if (action === 'arrived_at_pickup') {
          notificationTitle = 'Chauffeur arrivé';
          notificationBody = 'Votre chauffeur est arrivé au point de départ';
        } else if (action === 'pickup_client') {
          notificationTitle = 'Chauffeur en route';
          notificationBody = 'Votre chauffeur est en route pour vous récupérer';
        } else if (action === 'go_to_destination') {
          notificationTitle = 'Course terminée';
          notificationBody = 'Votre chauffeur vous a déposé à destination';
        }
        
        if (notificationTitle) {
          await sendNotification(
            clientResult.rows[0].device_token,
            notificationTitle,
            notificationBody
          );
        }
      }
      
      // Cycle de vie temps réel : événements mission_started / mission_completed
      const trackingService = getTrackingService();
      const clientIdFromMission = missionResult.rows[0].client_id as string;
      if (action === 'pickup_client') {
        // Le chauffeur est en route (mission en cours) : notifie le client.
        trackingService.broadcastToClient(clientIdFromMission, {
          type: 'mission_started',
          missionId,
          driverId,
          timestamp: new Date().toISOString(),
        });
      } else if (action === 'go_to_destination') {
        // Course terminée : retrait de l'abonnement tracking + événement final.
        trackingService.removeSubscriptionForMission(clientIdFromMission, missionId);
        trackingService.broadcastToClient(clientIdFromMission, {
          type: 'mission_completed',
          missionId,
          driverId,
          timestamp: new Date().toISOString(),
        });
      }
      
      res.json({
        message: `Mission action updated: ${action}`,
        newStatus
      });
      
    } catch (error) {
      console.error('Update mission action error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }
);

// Rate the driver after a completed taxi mission
// POST /api/taxi-bookings/missions/:missionId/rating
// Body: { note: 1-5, commentaire?: string }
router.post('/missions/:missionId/rating', requireClerkAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const missionId = String(req.params.missionId);
    const parsed = driverRatingCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Données de notation invalides', details: parsed.error.flatten() });
    }

    const authUserId = req.auth?.userId;
    if (!authUserId) return res.status(401).json({ error: 'Non autorisé' });

    const clientResult = await pool.query(
      'SELECT id, email, nom, prenom FROM clients WHERE clerk_user_id = $1',
      [authUserId]
    );
    const client = clientResult.rows[0];
    if (!client) return res.status(404).json({ error: 'Profil client introuvable' });

    const missionResult = await pool.query(
      'SELECT id, status, client_id, driver_id FROM missions WHERE id = $1',
      [missionId]
    );
    if (missionResult.rows.length === 0) {
      return res.status(404).json({ error: 'Mission introuvable' });
    }
    const mission = missionResult.rows[0];
    if (mission.status !== 'completed') {
      return res.status(400).json({ error: 'Seule une mission terminée peut être notée' });
    }
    if (mission.client_id !== client.id) {
      return res.status(403).json({ error: 'Cette mission ne vous appartient pas' });
    }

    const existingRating = await pool.query(
      'SELECT id FROM driver_ratings WHERE mission_id = $1',
      [missionId]
    );
    if (existingRating.rows.length > 0) {
      return res.status(409).json({ error: 'Vous avez déjà noté ce chauffeur pour cette mission' });
    }

    const ratingResult = await pool.query(
      `INSERT INTO driver_ratings (mission_id, driver_id, client_id, note, commentaire)
       VALUES ($1, $2, $3, $4, $5) RETURNING id, mission_id, driver_id, client_id, note, commentaire, created_at`,
      [missionId, mission.driver_id, mission.client_id, parsed.data.note, parsed.data.commentaire || '']
    );
    const rating = ratingResult.rows[0];
    if (!rating) {
      return res.status(500).json({ error: 'Échec de l\'enregistrement de la notation' });
    }

    // Notify the driver about the new rating (push)
    if (mission.driver_id) {
      const driverResult = await pool.query(
        'SELECT device_token FROM drivers WHERE id = $1',
        [mission.driver_id]
      );
      if (driverResult.rows[0]?.device_token) {
        await sendNotification(
          driverResult.rows[0].device_token,
          'Nouvelle note',
          `Vous avez reçu une note de ${parsed.data.note}/5 pour cette mission.`
        );
      }
    }

    res.status(201).json({
      rating,
    });

  } catch (error) {
    console.error('Create driver rating error:', error);
    next(error);
  }
});

// Get driver ratings (average + list) after completed missions
// GET /api/taxi-bookings/drivers/:driverId/ratings
router.get('/drivers/:driverId/ratings', async (req: Request, res: Response) => {
  try {
    const driverId = String(req.params.driverId);
    const limit = Math.min(parseInt(req.query.limit as string) || 50, 100);
    const offset = Math.max(parseInt(req.query.offset as string) || 0, 0);

    const ratingsResult = await pool.query(
      `SELECT id, mission_id, driver_id, client_id, note, commentaire, created_at
       FROM driver_ratings
       WHERE driver_id = $1
       ORDER BY created_at DESC
       LIMIT $2 OFFSET $3`,
      [driverId, limit, offset]
    );
    const ratings = ratingsResult.rows;

    const countResult = await pool.query(
      'SELECT COUNT(*)::int AS count FROM driver_ratings WHERE driver_id = $1',
      [driverId]
    );
    const count = countResult.rows[0]?.count ?? 0;

    const avgResult = await pool.query(
      'SELECT AVG(note)::float AS average FROM driver_ratings WHERE driver_id = $1',
      [driverId]
    );
    const average = avgResult.rows[0]?.average ?? null;

    res.json({
      driverId,
      ratings,
      average: average !== null ? Number(average) : null,
      count,
    });

  } catch (error) {
    console.error('Get driver ratings error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;