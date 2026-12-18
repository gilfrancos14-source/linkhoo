import { Router, Request, Response, NextFunction } from 'express';
import { body, query } from 'express-validator';
import { validateRequest } from '../utils/validateRequest';
import { pool } from '../db/pool';
import { sendNotification } from '../services/notifications';
import { getTrackingService } from '../services/locationTracking';
import { requireClerkAuth } from '../middleware/clerkAuth';
import { driverRatingCreateSchema } from '../validations/taxi';
import { requireDriverAuth, getDriverIdentity } from '../middleware/driverAuth';
import { createTaxiMissionPayment, getTaxiMissionPaymentSession } from '../services/taxiPayment';
import { PaymentServiceError } from '../payments/errors';
import type { MarketCode } from '../config/markets';
import {
  calculateTaxiFare,
  computeTaxiFare,
  estimateRouteLeg,
  getTaxiFareConfigAsync,
  isValidLatLng,
  parseDriverLocation,
  type RouteLegEstimate,
  type TaxiFareQuote,
} from '../services/taxiPricing';
import { parseGoogleMapsUrl } from '../utils/googleMaps';
import { geocodeAddress } from '../services/geocoding';
import type { LatLng } from '../services/routing/osrmProvider';

const router = Router();
/** Surface client (`/api/client/taxi`) : acteur déjà résolu par la surface. */
export const clientRouter = Router();
export const chauffeurRouter = Router();

function numberOrNull(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function parseLatLngQuery(lat: unknown, lng: unknown): LatLng | null {
  const latNum = numberOrNull(lat);
  const lngNum = numberOrNull(lng);
  if (latNum === null || lngNum === null) return null;
  const point = { lat: latNum, lng: lngNum };
  return isValidLatLng(point) ? point : null;
}

function emptyLeg(): RouteLegEstimate {
  return { distanceMeters: 0, durationSeconds: 0, source: 'unavailable' };
}

/**
 * Retrouve les coordonnées de la destination (appartement réservé) :
 *  - coordonnées fournies explicitement, sinon
 *  - roomId / reservationId → logement → lien Google Maps de la chambre
 *    (saisi à l'ajout de la chambre), puis coordonnées du gérant, puis
 *    géocodage de secours (quartier/ville/adresse).
 */
async function resolveDestinationCoords(params: {
  destinationLat?: unknown;
  destinationLng?: unknown;
  roomId?: unknown;
  reservationId?: unknown;
  address?: unknown;
  market?: unknown;
}): Promise<LatLng | null> {
  const explicit = parseLatLngQuery(params.destinationLat, params.destinationLng);
  if (explicit) return explicit;

  const market = typeof params.market === 'string' && params.market.trim() ? params.market.trim().toUpperCase() : null;
  const address =
    typeof params.address === 'string' && params.address.trim() ? params.address.trim() : null;

  const geocodeToLatLng = async (query: string): Promise<LatLng | null> => {
    const candidate = await geocodeAddress(query, { market });
    if (!candidate) return null;
    const point = { lat: candidate.lat, lng: candidate.lng };
    return isValidLatLng(point) ? point : null;
  };

  let roomId = typeof params.roomId === 'string' && params.roomId.trim() ? params.roomId.trim() : null;
  const reservationId =
    typeof params.reservationId === 'string' && params.reservationId.trim() ? params.reservationId.trim() : null;

  if (!roomId && reservationId) {
    try {
      const resa = await pool.query('SELECT room_id FROM reservations WHERE id = $1', [reservationId]);
      const found = resa.rows[0]?.room_id;
      if (typeof found === 'string' && found.trim()) roomId = found.trim();
    } catch (error) {
      console.warn('Resolve reservation room error:', error);
    }
  }

  if (roomId) {
    try {
      const roomResult = await pool.query(
        `SELECT g.property_lat, g.property_lng, r.maps_url, r.title, r.ville, r.quartier, r.pays
         FROM rooms r
         LEFT JOIN gerants g ON (g.clerk_user_id = r.gerant_id OR g.id::text = r.gerant_id)
         WHERE r.id = $1
         LIMIT 1`,
        [roomId],
      );
      const row = roomResult.rows[0];
      if (row) {
        // Priorité au lien Google Maps saisi à l'ajout de la chambre : il
        // localise précisément l'appartement, contrairement aux coordonnées
        // du gérant qui peuvent être absentes ou concerner un autre lieu.
        if (typeof row.maps_url === 'string' && row.maps_url.trim()) {
          const parsed = await parseGoogleMapsUrl(row.maps_url);
          if (parsed && isValidLatLng({ lat: parsed.lat, lng: parsed.lng })) {
            return { lat: parsed.lat, lng: parsed.lng };
          }
        }
        const propertyCoords = parseLatLngQuery(row.property_lat, row.property_lng);
        if (propertyCoords) return propertyCoords;
        // Repli : géocodage des champs géographiques du logement.
        const quartier = typeof row.quartier === 'string' ? row.quartier.trim() : '';
        const ville = typeof row.ville === 'string' ? row.ville.trim() : '';
        const pays = typeof row.pays === 'string' ? row.pays.trim() : '';
        const roomQueries = [
          [quartier, ville, pays].filter(Boolean).join(', '),
          [ville, pays].filter(Boolean).join(', '),
          ville,
        ].filter((q) => q.length >= 3);
        for (const q of roomQueries) {
          const coords = await geocodeToLatLng(q);
          if (coords) return coords;
        }
      }
    } catch (error) {
      console.warn('Resolve room destination coords error:', error);
    }
  }

  // Dernier repli : géocodage de l'adresse de destination fournie.
  if (address) {
    const coords = await geocodeToLatLng(address);
    if (coords) return coords;
  }
  return null;
}

function pricingFieldsFromFare(fare: TaxiFareQuote) {
  return {
    estimatedPrice: fare.price,
    estimatedDurationMinutes: fare.estimatedDurationMinutes,
    pricing: fare,
    approachDistanceMeters: fare.approachDistanceMeters,
    tripDistanceMeters: fare.tripDistanceMeters,
    totalDistanceMeters: fare.totalDistanceMeters,
  };
}

interface ClientMissionRow {
  id: string;
  status: string;
  price: string | number | null;
  is_paid: boolean | null;
  price_finalized_at: string | null;
  payment_reference: string | null;
  market: string | null;
  pickup_address: string;
  destination_address: string;
  approach_distance_m: number | null;
  trip_distance_m: number | null;
  total_distance_m: number | null;
  pricing_source: string | null;
  fare_breakdown: unknown;
  created_at: string;
  client_id: string;
  driver_id: string | null;
  driver_first_name: string | null;
  driver_last_name: string | null;
  /** Téléphone saisi à la réservation (repli : profil client). */
  client_phone_number: string | null;
  profile_phone: string | null;
  brand: string | null;
  model: string | null;
  license_plate: string | null;
}

/**
 * Charge une mission appartenant au client Clerk connecté. Sert aux endpoints
 * de suivi/paiement : un client ne peut jamais lire la course d'un autre.
 */
async function loadClientMissionForClerk(
  missionId: string,
  clerkUserId: string,
): Promise<ClientMissionRow | null> {
  const result = await pool.query(
    `SELECT m.id, m.status, m.price, m.is_paid, m.price_finalized_at,
            m.payment_reference, m.market, m.pickup_address, m.destination_address,
            m.approach_distance_m, m.trip_distance_m, m.total_distance_m,
            m.pricing_source, m.fare_breakdown, m.created_at, m.client_id, m.driver_id,
            m.client_phone_number, c.telephone AS profile_phone,
            d.first_name AS driver_first_name, d.last_name AS driver_last_name,
            v.brand, v.model, v.license_plate
     FROM missions m
     JOIN clients c ON c.id = m.client_id
     LEFT JOIN drivers d ON d.id = m.driver_id
     LEFT JOIN LATERAL (
       SELECT brand, model, license_plate
       FROM vehicles
       WHERE driver_id = m.driver_id AND is_active = true
       ORDER BY created_at ASC
       LIMIT 1
     ) v ON true
     WHERE m.id = $1 AND c.clerk_user_id = $2
     LIMIT 1`,
    [missionId, clerkUserId],
  );
  return (result.rows[0] as ClientMissionRow | undefined) ?? null;
}

interface CurrentClient {
  id: string;
  email: string;
}

/**
 * Client lié au jeton Clerk. Sur la surface client (`req.actor` déjà résolu
 * par `requireActor`), l'identité ne vient jamais du body/query ; sur les
 * alias historiques, on résout le profil Clerk. Retourne null si aucun
 * profil client n'existe.
 */
async function resolveCurrentClient(req: Request): Promise<CurrentClient | null> {
  let result: { rows: Array<Record<string, unknown>> };
  if (req.actor?.type === 'client') {
    result = await pool.query(
      'SELECT id, email FROM clients WHERE id = $1 LIMIT 1',
      [req.actor.id],
    );
  } else {
    const clerkUserId = req.auth?.userId;
    if (!clerkUserId) return null;
    result = await pool.query(
      'SELECT id, email FROM clients WHERE clerk_user_id = $1 LIMIT 1',
      [clerkUserId],
    );
  }
  const row = result.rows[0];
  if (!row || typeof row.id !== 'string') return null;
  return { id: row.id, email: typeof row.email === 'string' ? row.email : '' };
}

/** Vérifie qu'une réservation passée en paramètre appartient au client. */
async function reservationBelongsToClient(
  reservationId: string,
  clientEmail: string,
): Promise<boolean> {
  const result = await pool.query(
    'SELECT client_email FROM reservations WHERE id = $1 LIMIT 1',
    [reservationId],
  );
  const row = result.rows[0];
  if (!row) return false;
  return String(row.client_email ?? '').toLowerCase() === clientEmail.toLowerCase();
}

const availableVehiclesValidators = () => [
  query('pickupTime').isISO8601().withMessage('Valid pickup time is required'),
  query('pickupLocation').notEmpty().withMessage('Pickup location is required'),
  query('destinationLocation').notEmpty().withMessage('Destination location is required'),
  query('pickupLat').optional().isFloat({ min: -90, max: 90 }).withMessage('Invalid pickup latitude'),
  query('pickupLng').optional().isFloat({ min: -180, max: 180 }).withMessage('Invalid pickup longitude'),
  query('destinationLat').optional().isFloat({ min: -90, max: 90 }).withMessage('Invalid destination latitude'),
  query('destinationLng').optional().isFloat({ min: -180, max: 180 }).withMessage('Invalid destination longitude'),
  query('roomId').optional().isString(),
  query('reservationId').optional().isString(),
  query('market').optional().isString(),
  validateRequest,
];

// Get available vehicles for a client's reservation
const listAvailableVehicles = async (req: Request, res: Response) => {
  try {
    const { pickupTime, pickupLocation, destinationLocation } = req.query;

    // Parse pickup time
    const pickupDateTime = new Date(pickupTime as string);

    const pickupCoords = parseLatLngQuery(req.query.pickupLat, req.query.pickupLng);
    if (!pickupCoords) {
      return res.status(400).json({
        error: 'Coordonnées de prise en charge requises pour calculer le prix',
        code: 'PICKUP_COORDS_REQUIRED',
      });
    }
    const destinationCoords = await resolveDestinationCoords({
      destinationLat: req.query.destinationLat,
      destinationLng: req.query.destinationLng,
      roomId: req.query.roomId,
      reservationId: req.query.reservationId,
      address: destinationLocation,
      market: req.query.market,
    });
    if (!destinationCoords) {
      return res.status(400).json({
        error: 'Impossible de localiser la destination pour calculer le prix',
        code: 'DESTINATION_COORDS_REQUIRED',
      });
    }

    // Get available vehicles (drivers who are available and not on a mission)
    const availableVehicles = await pool.query(
      `SELECT v.id as vehicle_id, d.id as driver_id, d.first_name, d.last_name, 
              d.last_location, d.market as driver_market,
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

    const requestedMarket = typeof req.query.market === 'string' ? req.query.market : null;
    const defaultMarket = (requestedMarket || availableVehicles.rows[0]?.driver_market || 'CI').toString().toUpperCase();

    // Le trajet prise en charge → destination est commun à tous les chauffeurs.
    const tripLeg = await estimateRouteLeg(pickupCoords, destinationCoords, defaultMarket);

    // Calcule le prix de chaque véhicule selon :
    // approche (position du chauffeur → client) + trajet (client → destination).
    const vehicles = await Promise.all(
      availableVehicles.rows.map(async (vehicle) => {
        const market = (requestedMarket || vehicle.driver_market || defaultMarket).toString().toUpperCase();
        const driverLocation = parseDriverLocation(vehicle.last_location);
        const approachLeg = driverLocation
          ? await estimateRouteLeg(driverLocation, pickupCoords, market)
          : emptyLeg();
        const fareConfig = await getTaxiFareConfigAsync(market);
        const fare = computeTaxiFare({ approach: approachLeg, trip: tripLeg, market, config: fareConfig });
        return {
          id: vehicle.vehicle_id ?? vehicle.id ?? vehicle.driver_id,
          vehicleId: vehicle.vehicle_id ?? vehicle.id ?? vehicle.driver_id,
          driverId: vehicle.driver_id,
          driverName: `${vehicle.first_name ?? ''} ${vehicle.last_name ?? ''}`.trim(),
          brand: vehicle.brand,
          model: vehicle.model,
          year: vehicle.year,
          type: vehicle.type,
          hasAc: vehicle.has_ac,
          hasWiFi: vehicle.has_wifi,
          licensePlate: vehicle.license_plate,
          photos: Array.isArray(vehicle.photos) ? vehicle.photos : [],
          currentMissionId: vehicle.current_mission_id ?? null,
          ...pricingFieldsFromFare(fare),
        };
      })
    );

    const firstFare = vehicles[0]?.pricing ?? null;

    res.json({
      vehicles,
      availableVehicles: vehicles, // compat
      estimatedPrice: firstFare?.price ?? null,
      estimatedDurationMinutes: firstFare?.estimatedDurationMinutes ?? null,
      pricing: firstFare,
      pickupTime: pickupDateTime,
      pickupLocation,
      destinationLocation,
      pickupCoords,
      destinationCoords,
    });

  } catch (error) {
    console.error('Get available vehicles error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

router.get('/available-vehicles', availableVehiclesValidators(), listAvailableVehicles);
clientRouter.get('/vehicles', availableVehiclesValidators(), listAvailableVehicles);

const vehicleDetailValidators = () => [
  query('pickupLat').optional().isFloat({ min: -90, max: 90 }).withMessage('Invalid pickup latitude'),
  query('pickupLng').optional().isFloat({ min: -180, max: 180 }).withMessage('Invalid pickup longitude'),
  query('destinationLat').optional().isFloat({ min: -90, max: 90 }).withMessage('Invalid destination latitude'),
  query('destinationLng').optional().isFloat({ min: -180, max: 180 }).withMessage('Invalid destination longitude'),
  query('roomId').optional().isString(),
  query('reservationId').optional().isString(),
  query('market').optional().isString(),
  validateRequest,
];

// Get vehicle details
const getVehicleDetail = async (req: Request, res: Response) => {
  try {
    const { vehicleId } = req.params;

    // Get vehicle details
    const vehicleResult = await pool.query(
      `SELECT v.id, v.brand, v.model, v.year, v.type, v.has_ac, v.has_wifi, 
              v.license_plate, v.photos,
              d.id as driver_id, d.first_name, d.last_name, d.phone_number,
              d.last_location, d.market as driver_market
       FROM vehicles v
       JOIN drivers d ON v.driver_id = d.id
       WHERE v.id = $1 AND v.is_active = true AND d.status = 'active'`,
      [vehicleId]
    );

    if (vehicleResult.rows.length === 0) {
      return res.status(404).json({ error: 'Vehicle not found' });
    }

    const vehicle = vehicleResult.rows[0];
    const { last_location, driver_market, ...responseVehicle } = vehicle;

    // Prix calculé à partir des distances réelles (approche + trajet).
    // Si les coordonnées manquent, on renvoie le véhicule sans estimation aléatoire.
    const pickupCoords = parseLatLngQuery(req.query.pickupLat, req.query.pickupLng);
    const destinationCoords = pickupCoords
      ? await resolveDestinationCoords({
          destinationLat: req.query.destinationLat,
          destinationLng: req.query.destinationLng,
          roomId: req.query.roomId,
          reservationId: req.query.reservationId,
          address: req.query.destinationLocation,
          market: req.query.market,
        })
      : null;

    let fare: TaxiFareQuote | null = null;
    if (pickupCoords && destinationCoords) {
      const market = (
        (typeof req.query.market === 'string' && req.query.market) ||
        driver_market ||
        'CI'
      )
        .toString()
        .toUpperCase();
      fare = await calculateTaxiFare({
        driverLocation: parseDriverLocation(last_location),
        pickup: pickupCoords,
        destination: destinationCoords,
        market,
      });
    }

    res.json({
      vehicle: responseVehicle,
      ...(fare
        ? pricingFieldsFromFare(fare)
        : { estimatedPrice: null, estimatedDurationMinutes: null, pricing: null }),
    });

  } catch (error) {
    console.error('Get vehicle details error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

router.get('/vehicle/:vehicleId', vehicleDetailValidators(), getVehicleDetail);
clientRouter.get('/vehicles/:vehicleId', vehicleDetailValidators(), getVehicleDetail);

const createMissionValidators = () => [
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
  body('roomId').optional({ nullable: true }).isString(),
  body('reservationId').optional({ nullable: true }).isString(),
  body('market').optional({ nullable: true }).isString(),
  validateRequest,
];

// Create taxi mission
const createMission = async (req: Request, res: Response) => {
  try {
    const currentClient = await resolveCurrentClient(req);
    if (!currentClient) {
      return res.status(403).json({ error: 'Profil client introuvable' });
    }
    const clientId = currentClient.id;

    const {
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
      market,
      roomId,
      reservationId,
    } = req.body;

    const reservationRef =
      typeof reservationId === 'string' && reservationId.trim() ? reservationId.trim() : null;
    if (reservationRef && !(await reservationBelongsToClient(reservationRef, currentClient.email))) {
      return res.status(404).json({ error: 'Réservation introuvable' });
    }

    // Get vehicle and driver details
    const vehicleResult = await pool.query(
      `SELECT v.id, v.brand, v.model, v.year,
              d.id as driver_id, d.first_name, d.last_name, d.device_token, d.last_location, d.market as driver_market
       FROM vehicles v
       JOIN drivers d ON v.driver_id = d.id
       WHERE v.id = $1 AND v.is_active = true AND d.status = 'active'`,
      [vehicleId]
    );

    if (vehicleResult.rows.length === 0) {
      return res.status(404).json({ error: 'Vehicle not found' });
    }

    const vehicle = vehicleResult.rows[0];

    const pickupCoords = parseLatLngQuery(pickupLat, pickupLng);
    if (!pickupCoords) {
      return res.status(400).json({
        error: 'Coordonnées de prise en charge requises pour calculer le prix',
        code: 'PICKUP_COORDS_REQUIRED',
      });
    }
    const destinationCoords = await resolveDestinationCoords({
      destinationLat,
      destinationLng,
      roomId,
      reservationId: reservationRef,
      address: destinationAddress,
      market,
    });
    if (!destinationCoords) {
      return res.status(400).json({
        error: 'Impossible de localiser la destination pour calculer le prix',
        code: 'DESTINATION_COORDS_REQUIRED',
      });
    }

    const missionMarket = (market || vehicle.driver_market || 'CI').toString().toUpperCase();
    const fare = await calculateTaxiFare({
      driverLocation: parseDriverLocation(vehicle.last_location),
      pickup: pickupCoords,
      destination: destinationCoords,
      market: missionMarket,
    });
    const estimatedPrice = fare.price;

    const pickupLatNum = pickupCoords.lat;
    const pickupLngNum = pickupCoords.lng;
    const destinationLatNum = destinationCoords.lat;
    const destinationLngNum = destinationCoords.lng;

    const pickupLocation = { address: pickupAddress, lat: pickupLatNum, lng: pickupLngNum };
    const destinationLocation = { address: destinationAddress, lat: destinationLatNum, lng: destinationLngNum };

    // Create mission (prix calculé côté serveur, jamais fourni par le client)
    const missionResult = await pool.query(
      `INSERT INTO missions (
        client_id, driver_id, pickup_address, destination_address, 
        pickup_location, destination_location, price, pickup_time,
        client_phone_number, airport, flight_number, arrival_time, status,
        pickup_lat, pickup_lng, destination_lat, destination_lng, market,
        approach_distance_m, trip_distance_m, total_distance_m, pricing_source, fare_breakdown,
        reservation_id, vehicle_id
      ) VALUES (
        $1, $2, $3, $4,
        $5, $6, $7, $8,
        $9, $10, $11, $12, 'pending',
        $13, $14, $15, $16, $17,
        $18, $19, $20, $21, $22::jsonb,
        $23, $24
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
        pickupLatNum,
        pickupLngNum,
        destinationLatNum,
        destinationLngNum,
        missionMarket,
        fare.approachDistanceMeters,
        fare.tripDistanceMeters,
        fare.totalDistanceMeters,
        fare.pricingSource,
        JSON.stringify(fare),
        reservationRef,
        vehicle.id,
      ]
    );

    const missionId = missionResult.rows[0].id;

    // Notification au chauffeur : la course n'est pas encore réglée. Le prix
    // définitif sera calculé à l'acceptation, avec sa position réelle, puis
    // le client recevra une demande de paiement.
    if (vehicle.device_token) {
      await sendNotification(
        vehicle.device_token,
        'Nouvelle demande de course',
        `Course de ${pickupAddress} à ${destinationAddress}. Prix indicatif : ${estimatedPrice} XOF. Ouvrez l'application pour accepter.`
      );
    }

    res.json({
      message: 'Mission created successfully',
      missionId,
      ...pricingFieldsFromFare(fare),
      priceFinalized: false,
      vehicle: {
        id: vehicle.id,
        brand: vehicle.brand,
        model: vehicle.model,
        year: vehicle.year,
        driverName: `${vehicle.first_name} ${vehicle.last_name}`
      },
      // Le paiement n'est créé qu'après l'acceptation du chauffeur : c'est
      // elle qui fixe le prix définitif (position réelle au départ).
      payment: { state: 'awaiting_acceptance' as const },
    });

  } catch (error) {
    console.error('Create mission error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

router.post('/create-mission', requireClerkAuth, createMissionValidators(), createMission);
clientRouter.post('/missions', createMissionValidators(), createMission);

const clientMissionsValidators = () => [
  query('reservationId').optional({ nullable: true }).isString(),
  validateRequest,
];

// Get client missions
const listClientMissions = async (req: Request, res: Response) => {
  try {
    const currentClient = await resolveCurrentClient(req);
    if (!currentClient) {
      return res.status(403).json({ error: 'Profil client introuvable' });
    }
    const clientId = currentClient.id;
    const reservationId =
      typeof req.query.reservationId === 'string' && req.query.reservationId.trim()
        ? req.query.reservationId.trim()
        : null;

    const result = await pool.query(
      `SELECT m.id, m.status, m.pickup_address, m.destination_address, m.price, 
             m.is_paid, m.price_finalized_at, m.created_at, m.completed_at,
             m.pickup_time, m.reservation_id, m.client_phone_number,
             COALESCE(m.vehicle_id, (SELECT v2.id FROM vehicles v2 WHERE v2.driver_id = m.driver_id LIMIT 1)) as vehicle_id,
             d.first_name as driver_first_name, d.last_name as driver_last_name,
             v.brand, v.model, v.license_plate
      FROM missions m
      JOIN drivers d ON m.driver_id = d.id
      JOIN vehicles v ON m.driver_id = v.driver_id
      WHERE m.client_id = $1
        AND ($2::text IS NULL OR m.reservation_id = $2::text)
      ORDER BY m.created_at DESC`,
      [clientId, reservationId]
    );

    res.json({
      missions: result.rows
    });

  } catch (error) {
    console.error('Get client missions error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

router.get('/client-missions', requireClerkAuth, clientMissionsValidators(), listClientMissions);
clientRouter.get('/missions', clientMissionsValidators(), listClientMissions);

// Suivi d'une course côté client : statut, prix définitif, session de paiement.
// Utilisé par la page de réservation pour attendre l'acceptation du chauffeur,
// puis afficher le montant définitif à régler.
const getMissionSummary = async (req: Request, res: Response) => {
  try {
    const missionId = String(req.params.missionId);
    const authUserId = req.actor?.clerkUserId ?? req.auth?.userId;
    if (!authUserId) return res.status(401).json({ error: 'Non autorisé' });

    const mission = await loadClientMissionForClerk(missionId, authUserId);
    if (!mission) return res.status(404).json({ error: 'Mission introuvable' });

    let payment: Awaited<ReturnType<typeof getTaxiMissionPaymentSession>> = null;
    if (!mission.is_paid && mission.payment_reference) {
      try {
        payment = await getTaxiMissionPaymentSession(missionId);
      } catch (error) {
        console.error('Read taxi mission payment session error:', error);
      }
    }

    const priceFinalized = Boolean(mission.price_finalized_at);

    res.json({
      missionId: mission.id,
      status: mission.status,
      price: Number(mission.price ?? 0),
      priceFinalized,
      isPaid: Boolean(mission.is_paid),
      canPay: priceFinalized && !mission.is_paid && mission.status !== 'cancelled',
      pickupAddress: mission.pickup_address,
      destinationAddress: mission.destination_address,
      // Téléphone saisi à la réservation (repli sur le profil client).
      clientPhoneNumber: mission.client_phone_number || mission.profile_phone || null,
      approachDistanceMeters: mission.approach_distance_m,
      tripDistanceMeters: mission.trip_distance_m,
      totalDistanceMeters: mission.total_distance_m,
      pricingSource: mission.pricing_source,
      pricing: mission.fare_breakdown ?? null,
      driver: mission.driver_id
        ? {
            id: mission.driver_id,
            name: `${mission.driver_first_name ?? ''} ${mission.driver_last_name ?? ''}`.trim(),
          }
        : null,
      vehicle: mission.brand
        ? { brand: mission.brand, model: mission.model, licensePlate: mission.license_plate }
        : null,
      payment: payment ? { state: 'checkout' as const, session: payment } : null,
      createdAt: mission.created_at,
    });
  } catch (error) {
    console.error('Get taxi mission summary error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

router.get('/missions/:missionId/summary', requireClerkAuth, getMissionSummary);
clientRouter.get('/missions/:missionId/summary', getMissionSummary);

const createMissionPaymentSession = async (req: Request, res: Response) => {
  try {
    const missionId = String(req.params.missionId);
    const authUserId = req.actor?.clerkUserId ?? req.auth?.userId;
    if (!authUserId) return res.status(401).json({ error: 'Non autorisé' });

    const mission = await loadClientMissionForClerk(missionId, authUserId);
    if (!mission) return res.status(404).json({ error: 'Mission introuvable' });

    if (mission.is_paid) {
      return res.json({ state: 'paid' as const });
    }
    if (mission.status === 'cancelled') {
      return res.status(409).json({ error: 'Cette course a été annulée', code: 'MISSION_CANCELLED' });
    }
    if (!mission.price_finalized_at) {
      return res.status(409).json({
        error: "Le prix définitif n'est pas encore fixé : attendez l'acceptation du chauffeur.",
        code: 'PRICE_NOT_FINALIZED',
      });
    }

    const existing = await getTaxiMissionPaymentSession(missionId);
    if (existing) {
      return res.json({ state: 'checkout' as const, session: existing });
    }

    const price = Math.max(0, Math.round(Number(mission.price ?? 0)));
    if (price <= 0) {
      return res.status(409).json({ error: 'Montant de course invalide', code: 'INVALID_FARE' });
    }

    const missionMarket = String(mission.market ?? 'CI').toUpperCase() as MarketCode;
    const session = await createTaxiMissionPayment({
      missionId,
      amountXof: price,
      market: missionMarket,
      clientId: String(mission.client_id),
      description: `Course taxi — ${mission.pickup_address} → ${mission.destination_address}`,
      returnPath: `/${missionMarket.toLowerCase()}/reservation/taxi?mission=${encodeURIComponent(missionId)}`,
    });

    res.json({ state: 'checkout' as const, session });
  } catch (error) {
    if (error instanceof PaymentServiceError) {
      return res.status(error.status).json({ error: error.message, code: error.code });
    }
    console.error('Create taxi mission payment session error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

// Crée (ou réutilise) la session de paiement PawaPay de la course. Refusé tant
// que le chauffeur n'a pas accepté : le prix définitif n'existe pas encore.
router.post('/missions/:missionId/payment-session', requireClerkAuth, createMissionPaymentSession);
clientRouter.post('/missions/:missionId/payment-session', createMissionPaymentSession);

// Update mission action (arrived / pickup client / go to destination)
const missionActionArgs: any[] = [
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

      // Le client paie après l'acceptation (prix définitif). Le chauffeur ne
      // peut pas démarrer la course tant que le règlement n'est pas confirmé.
      if (action === 'pickup_client' && !mission.is_paid) {
        return res.status(409).json({
          error: 'La course doit être payée avant de démarrer',
          code: 'MISSION_NOT_PAID',
        });
      }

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
];
router.patch('/missions/:missionId/action', ...missionActionArgs);
chauffeurRouter.patch('/:missionId/action', ...missionActionArgs);

// Rate the driver after a completed taxi mission
// POST /api/taxi-bookings/missions/:missionId/rating
// Body: { note: 1-5, commentaire?: string }
const createMissionRating = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const missionId = String(req.params.missionId);
    const parsed = driverRatingCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Données de notation invalides', details: parsed.error.flatten() });
    }

    const authUserId = req.actor?.clerkUserId ?? req.auth?.userId;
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
};

router.post('/missions/:missionId/rating', requireClerkAuth, createMissionRating);
clientRouter.post('/missions/:missionId/rating', createMissionRating);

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