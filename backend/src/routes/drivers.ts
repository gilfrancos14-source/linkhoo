import { Router, Request, Response } from 'express';
import { body } from 'express-validator';
import { validateRequest } from '../utils/validateRequest';
import { hashPassword, comparePassword } from '../utils/password';
import { createToken } from '../utils/jwt';
import { uploadFiles } from '../utils/upload';
import { pool } from '../db/pool';
import { getSignedObjectUrl } from '../db/storage';
import { sendNotification } from '../services/notifications';
import { getTrackingService } from '../services/locationTracking';
import { locationTrackingApiService } from '../services/locationTrackingApi';
import { requireDriverAuth, requireDriverRegistrationAuth, requireDriverOrClerkAuth, getDriverIdentity } from '../middleware/driverAuth';
import {
  calculateTaxiFare,
  computeTaxiFare,
  getDriverLocationMaxAgeMs,
  getDriverLocationRefetchTimeoutMs,
  isValidLatLng,
  parseDriverLocation,
  type TaxiFareQuote,
} from '../services/taxiPricing';
import { createTaxiMissionPayment } from '../services/taxiPayment';
import { notifyClientTaxiAccepted } from '../services/clientNotifications';
import type { MarketCode } from '../config/markets';

const router = Router();
/** Surface client (`/api/client/tracking/drivers`) : position du chauffeur suivi. */
export const clientRouter = Router();
/** Surface chauffeur canonique */
export const chauffeurAuthRouter = Router();
export const chauffeurProfileRouter = Router();
export const chauffeurMissionsRouter = Router();

const regAuth = (method: 'get'|'post'|'patch'|'put'|'delete', path: string, ...handlers: any[]) => {
  (router as any)[method](path, ...handlers);
  (chauffeurAuthRouter as any)[method](path, ...handlers);
};

type Coordinates = { lat: number; lng: number };

interface DriverLocationRow {
  last_location: unknown;
  market: string | null;
  history_location: unknown;
  history_created_at: string | Date | null;
}

/**
 * Dernière position exploitable du chauffeur pour facturer l'approche.
 *
 * Seule une position plus jeune que `maxAgeMs` est retenue ; une position plus
 * ancienne est ignorée (mieux vaut ne pas facturer d'approche que facturer un
 * trajet fantôme). `last_location` ne sert que de repli quand aucun historique
 * n'existe (chauffeurs créés avant la table d'historique).
 */
async function loadLatestDriverLocation(
  driverId: string,
  maxAgeMs: number,
): Promise<{ location: Coordinates | null; market: string | null }> {
  const result = await pool.query(
    `SELECT d.last_location, d.market,
            h.location AS history_location, h.created_at AS history_created_at
     FROM drivers d
     LEFT JOIN LATERAL (
       SELECT location, created_at
       FROM driver_location_history
       WHERE driver_id = d.id
       ORDER BY created_at DESC
       LIMIT 1
     ) h ON true
     WHERE d.id = $1`,
    [driverId],
  );

  const row = result.rows[0] as DriverLocationRow | undefined;
  if (!row) return { location: null, market: null };

  let location = parseDriverLocation(row.last_location);
  if (row.history_location && row.history_created_at) {
    const historyAt = new Date(row.history_created_at).getTime();
    const fresh = Number.isFinite(historyAt) && Date.now() - historyAt <= maxAgeMs;
    location = fresh ? parseDriverLocation(row.history_location) ?? location : null;
  }

  return { location, market: row.market ?? null };
}

// Driver registration step 1
regAuth('post', '/register-step-1',
  [
    body('firstName').notEmpty().withMessage('First name is required'),
    body('lastName').notEmpty().withMessage('Last name is required'),
    body('email').isEmail().withMessage('Valid email is required'),
    body('phoneNumber').notEmpty().withMessage('Phone number is required'),
    body('password').isLength({ min: 8 }).withMessage('Password must be at least 8 characters'),
    body('address').notEmpty().withMessage('Address is required'),
    validateRequest
  ],
  async (req: Request, res: Response) => {
    try {
      const { firstName, lastName, email, phoneNumber, password, address } = req.body;
      
      // Check if email already exists
      const existingUser = await pool.query(
        'SELECT id::text FROM clients WHERE email = $1 UNION SELECT id::text FROM drivers WHERE email = $1',
        [email]
      );
      
      if (existingUser.rows.length > 0) {
        return res.status(409).json({ error: 'Email already exists' });
      }
      
      // Hash password
      const hashedPassword = await hashPassword(password);
      
      // Create driver with step 1
      const result = await pool.query(
        `INSERT INTO drivers (first_name, last_name, email, phone_number, password, address, current_step)
         VALUES ($1, $2, $3, $4, $5, $6, 'step_2')
         RETURNING id, first_name, last_name, email, phone_number, address, current_step, created_at`,
        [firstName, lastName, email, phoneNumber, hashedPassword, address]
      );
      
      const driver = result.rows[0];
      
      // Token limité à l'inscription : il ne donne aucun accès aux endpoints métier.
      const registrationToken = createToken({ id: driver.id, role: 'driver_registration' });

      res.status(201).json({
        message: 'Driver registration step 1 completed. Please proceed to step 2.',
        driver,
        registrationToken,
        nextStep: 'step_2'
      });
      
    } catch (error) {
      console.error('Driver registration step 1 error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }
);

// Driver registration step 2 - Upload verification documents
regAuth('post', '/register-step-2',
  requireDriverRegistrationAuth,
  uploadFiles('verification-docs', 3).fields([
    { name: 'facePhoto', maxCount: 1 },
    { name: 'driverLicense', maxCount: 1 },
    { name: 'carteGrise', maxCount: 1 }
  ]),
  async (req: Request, res: Response) => {
    try {
      const driverId = getDriverIdentity(req)?.id;
      if (!driverId) {
        return res.status(401).json({ error: 'Driver authentication required' });
      }

      // Check if driver exists and is on step 2
      const driverResult = await pool.query(
        'SELECT id, current_step FROM drivers WHERE id = $1',
        [driverId]
      );
      
      if (driverResult.rows.length === 0) {
        return res.status(404).json({ error: 'Driver not found' });
      }
      
      const driver = driverResult.rows[0];
      if (driver.current_step !== 'step_2') {
        return res.status(400).json({ error: 'Driver not on step 2' });
      }
      
      // Check if files were uploaded
      const files = req.files as Record<string, { path: string }[]> | undefined;
      if (!files?.facePhoto?.[0] || !files?.driverLicense?.[0] || !files?.carteGrise?.[0]) {
        return res.status(400).json({ error: 'Face photo, driver license and carte grise are required' });
      }
      
      const facePhotoPath = files.facePhoto[0].path;
      const driverLicensePath = files.driverLicense[0].path;
      const carteGrisePath = files.carteGrise[0].path;
      
      // Save verification documents
      await pool.query(
        `INSERT INTO driver_verification_documents (driver_id, type, file_path, status)
         VALUES 
         ($1, 'face_photo', $2, 'pending'),
         ($1, 'driver_license', $3, 'pending'),
         ($1, 'carte_grise', $4, 'pending')`,
        [driverId, facePhotoPath, driverLicensePath, carteGrisePath]
      );
      
      // Update driver step
      await pool.query(
        'UPDATE drivers SET current_step = $1 WHERE id = $2',
        ['step_3', driverId]
      );
      
      res.json({
        message: 'Verification documents uploaded successfully. Please proceed to step 3.',
        nextStep: 'step_3'
      });
      
    } catch (error) {
      console.error('Driver registration step 2 error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }
);

// Driver registration step 3 - Add vehicle
regAuth('post', '/register-step-3',
  requireDriverRegistrationAuth,
  // multer doit tourner AVANT la validation : les champs sont dans req.body
  // une fois le multipart parsé.
  uploadFiles('images', 8).array('vehiclePhotos', 8),
  [
    body('brand').notEmpty().withMessage('Brand is required'),
    body('model').notEmpty().withMessage('Model is required'),
    body('year').isInt({ min: 1900, max: new Date().getFullYear() + 1 })
      .withMessage('Valid year is required'),
    body('type').isIn(['sedan', 'suv', 'van', 'luxury']).withMessage('Valid vehicle type is required'),
    body('hasAC').isBoolean().withMessage('AC status is required'),
    body('hasWiFi').isBoolean().withMessage('WiFi status is required'),
    body('licensePlate').notEmpty().withMessage('License plate is required'),
    validateRequest
  ],
  async (req: Request, res: Response) => {
    try {
      const driverId = getDriverIdentity(req)?.id;
      if (!driverId) {
        return res.status(401).json({ error: 'Driver authentication required' });
      }

      // Check if driver exists and is on step 3
      const driverResult = await pool.query(
        'SELECT id, current_step FROM drivers WHERE id = $1',
        [driverId]
      );
      
      if (driverResult.rows.length === 0) {
        return res.status(404).json({ error: 'Driver not found' });
      }
      
      const driver = driverResult.rows[0];
      if (driver.current_step !== 'step_3') {
        return res.status(400).json({ error: 'Driver not on step 3' });
      }
      
      const { brand, model, year, type, hasAC, hasWiFi, licensePlate } = req.body;
      
      // Handle vehicle photos
      const uploaded = (req.files as { path: string }[] | undefined) || [];
      const photos = Array.isArray(uploaded) ? uploaded.map((f) => f.path) : [];
      
      // Create vehicle
      const vehicleResult = await pool.query(
        `INSERT INTO vehicles (driver_id, brand, model, year, type, has_ac, has_wifi, license_plate, photos)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id`,
        [driverId, brand, model, parseInt(year), type, hasAC, hasWiFi, licensePlate, photos]
      );
      
      // Update driver to completed
      await pool.query(
        'UPDATE drivers SET current_step = $1 WHERE id = $2',
        ['completed', driverId]
      );
      
      res.json({
        message: 'Vehicle registered successfully. Registration completed.',
        vehicleId: vehicleResult.rows[0].id,
        nextStep: 'completed'
      });
      
    } catch (error) {
      console.error('Driver registration step 3 error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }
);

// Driver login
regAuth('post', '/login',
  [
    body('email').isEmail().withMessage('Valid email is required'),
    body('password').notEmpty().withMessage('Password is required'),
    validateRequest
  ],
  async (req: Request, res: Response) => {
    try {
      const { email, password } = req.body;
      
      // Find driver by email
      const result = await pool.query(
        'SELECT id, first_name, last_name, email, password, status, current_step FROM drivers WHERE email = $1',
        [email]
      );
      
      if (result.rows.length === 0) {
        return res.status(401).json({ error: 'Invalid credentials' });
      }
      
      const driver = result.rows[0];
      
      // Check password
      const isPasswordValid = await comparePassword(password, driver.password);
      if (!isPasswordValid) {
        return res.status(401).json({ error: 'Invalid credentials' });
      }
      
      // Check if driver is verified
      if (driver.status !== 'verified' && driver.status !== 'active') {
        return res.status(403).json({ error: 'Account not verified' });
      }
      
      // Generate JWT token
      const token = createToken({ 
        id: driver.id, 
        email: driver.email, 
        role: 'driver' 
      });
      
      res.json({
        message: 'Login successful',
        token,
        driver: {
          id: driver.id,
          firstName: driver.first_name,
          lastName: driver.last_name,
          email: driver.email,
          status: driver.status,
          currentStep: driver.current_step
        }
      });
      
    } catch (error) {
      console.error('Driver login error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }
);

// Driver login with phone number
regAuth('post', '/login/phone',
  [
    body('phoneNumber').notEmpty().withMessage('Phone number is required'),
    body('password').notEmpty().withMessage('Password is required'),
    validateRequest
  ],
  async (req: Request, res: Response) => {
    try {
      const { phoneNumber, password } = req.body;

      // Normalisation : "+225 07 00 00 00" et "+22507000000" désignent le même numéro.
      const digits = String(phoneNumber).replace(/\D/g, '');
      const result = await pool.query(
        `SELECT id, first_name, last_name, email, phone_number, password, status, current_step
         FROM drivers
         WHERE regexp_replace(phone_number, '\\D', '', 'g') = $1`,
        [digits]
      );
      
      if (result.rows.length === 0) {
        return res.status(401).json({ error: 'Invalid credentials' });
      }
      
      const driver = result.rows[0];
      
      // Check password
      const isPasswordValid = await comparePassword(password, driver.password);
      if (!isPasswordValid) {
        return res.status(401).json({ error: 'Invalid credentials' });
      }
      
      // Check if driver is verified
      if (driver.status !== 'verified' && driver.status !== 'active') {
        return res.status(403).json({ error: 'Account not verified' });
      }
      
      // Generate JWT token
      const token = createToken({ 
        id: driver.id, 
        email: driver.email, 
        role: 'driver' 
      });
      
      res.json({
        message: 'Login successful',
        token,
        driver: {
          id: driver.id,
          firstName: driver.first_name,
          lastName: driver.last_name,
          email: driver.email,
          status: driver.status,
          currentStep: driver.current_step
        }
      });
      
    } catch (error) {
      console.error('Driver phone login error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }
);

// Get driver profile (own profile only)
const getProfileHandler = async (req: Request, res: Response) => {
  try {
    const driverId = getDriverIdentity(req)!.id;
    
    const result = await pool.query(
      `SELECT d.id, d.first_name, d.last_name, d.email, d.phone_number, d.address, 
              d.status, d.current_step, d.balance, d.is_available, d.is_online,
              v.id as vehicle_id, v.brand, v.model, v.year, v.type, v.has_ac, 
              v.has_wifi, v.license_plate, v.photos, v.is_active
       FROM drivers d
       LEFT JOIN vehicles v ON d.id = v.driver_id
       WHERE d.id = $1`,
      [driverId]
    );
    
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Driver not found' });
    }
    
    const driver = result.rows[0];
    
    // Get verification documents status
    const verificationResult = await pool.query(
      'SELECT type, status, file_path FROM driver_verification_documents WHERE driver_id = $1',
      [driverId]
    );

    // Photo de profil : document face_photo, servie via URL signée
    let avatarUrl: string | null = null;
    const faceDoc = verificationResult.rows.find((d: any) => d.type === 'face_photo');
    if (faceDoc?.file_path) {
      const rel = String(faceDoc.file_path).split(/[\\/]verification-docs[\\/]/).pop();
      if (rel && !rel.includes('/')) {
        avatarUrl = getSignedObjectUrl('verification-docs', rel);
      }
    }
    
    // Get driver ratings average (after completed missions)
    const ratingsResult = await pool.query(
      'SELECT AVG(note)::float AS average, COUNT(*)::int AS count FROM driver_ratings WHERE driver_id = $1',
      [driverId]
    );
    const averageRating = ratingsResult.rows[0]?.average ?? null;
    const ratingsCount = ratingsResult.rows[0]?.count ?? 0;
    
    res.json({
      driver,
      avatarUrl,
      verificationDocuments: verificationResult.rows.map((d: any) => ({ type: d.type, status: d.status })),
      averageRating: averageRating !== null ? Number(averageRating) : null,
      ratingsCount: ratingsCount ?? 0
    });
    
  } catch (error) {
    console.error('Get driver profile error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};
router.get('/profile', requireDriverAuth, getProfileHandler);
chauffeurProfileRouter.get('/', requireDriverAuth, getProfileHandler);

// Save driver push/device token
const patchDeviceTokenHandler = async (req: Request, res: Response) => {
  try {
    const driverId = getDriverIdentity(req)!.id;
    const token = String(req.body?.token || '').trim();
    if (!token) return res.status(400).json({ error: 'token is required' });
    await pool.query('UPDATE drivers SET device_token = $1, updated_at = now() WHERE id = $2', [token, driverId]);
    return res.json({ message: 'Device token saved' });
  } catch (error) {
    console.error('Save driver device token error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
};
router.patch('/device-token', requireDriverAuth, patchDeviceTokenHandler);
chauffeurProfileRouter.patch('/device-token', requireDriverAuth, patchDeviceTokenHandler);

// Update driver availability (own status only)
const patchAvailabilityHandler = async (req: Request, res: Response) => {
  try {
    const driverId = getDriverIdentity(req)!.id;
    const isAvailable = req.body.isAvailable;

    if (typeof isAvailable !== 'boolean') {
      return res.status(400).json({ error: 'isAvailable must be a boolean' });
    }
    
    await pool.query(
      'UPDATE drivers SET is_available = $1, updated_at = now() WHERE id = $2',
      [isAvailable, driverId]
    );
    
    res.json({
      message: `Driver availability updated to ${isAvailable}`,
      isAvailable
    });
    
  } catch (error) {
    console.error('Update driver availability error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};
router.patch('/availability', requireDriverAuth, patchAvailabilityHandler);
chauffeurProfileRouter.patch('/availability', requireDriverAuth, patchAvailabilityHandler);

// Position actuelle d'un chauffeur (utilisAce par la carte de suivi client).
// SAccurisAce : chauffeur authentifiAc (lui-mA?me uniquement) ou client authentifiAc
// (Clerk) engagAc dans une mission avec ce chauffeur. Plus d'accA"s public.
const getDriverLocationHandler = async (req: Request, res: Response) => {
  try {
    const { driverId } = req.params;
    const driverIdentity = getDriverIdentity(req);

    if (driverIdentity?.role === 'driver') {
      // Un chauffeur ne consulte que sa propre position.
      if (String(driverIdentity.id) !== String(driverId)) {
        return res.status(403).json({ error: 'Forbidden' });
      }
    } else {
      const clerkUserId = (req as any).auth?.userId;
      if (!clerkUserId) {
        return res.status(401).json({ error: 'Authentication required' });
      }
      const mission = await pool.query(
        `SELECT m.id FROM missions m JOIN clients c ON c.id = m.client_id
         WHERE m.driver_id = $1 AND c.clerk_user_id = $2
           AND m.status IN ('accepted', 'in_progress')
         ORDER BY m.created_at DESC LIMIT 1`,
        [driverId, clerkUserId],
      );
      if (mission.rows.length === 0) {
        return res.status(403).json({ error: 'Forbidden' });
      }
    }

    const result = await pool.query(
      'SELECT last_location FROM drivers WHERE id = $1',
      [driverId],
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Driver not found' });
    }

    const raw = result.rows[0].last_location;
    if (!raw) {
      return res.status(204).send();
    }

    const location = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return res.json(location);
  } catch (error) {
    console.error('Get driver location error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
};

router.get('/:driverId/location', requireDriverOrClerkAuth, getDriverLocationHandler);
// Surface client (/api/client/tracking/drivers/:driverId/location) - garde acteur d�j� appliqu�e
clientRouter.get('/:driverId/location', getDriverLocationHandler);
// Get driver missions (own missions only)
const getMissionsHandler = async (req: Request, res: Response) => {
  try {
    const driverId = getDriverIdentity(req)!.id;
    const status = req.query.status as string;
    
    let query = `
      SELECT m.id, m.status, m.pickup_address, m.destination_address, m.price, 
             m.is_paid, m.price_finalized_at, m.created_at, m.completed_at, m.actions,
             m.pickup_lat, m.pickup_lng, m.destination_lat, m.destination_lng,
             c.prenom as client_first_name, c.nom as client_last_name,
             COALESCE(NULLIF(m.client_phone_number, ''), c.telephone) as client_phone_number
      FROM missions m
      JOIN clients c ON m.client_id = c.id
      WHERE m.driver_id = $1
    `;
    
    const queryParams = [driverId];

    // Le frontend envoie `status=accepted,in_progress` : accepter une liste
    // séparée par des virgules, et garder le cas d'un statut unique.
    if (status) {
      const statuses = status
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);
      if (statuses.length === 1) {
        query += ' AND m.status = $2';
        queryParams.push(statuses[0]);
      } else if (statuses.length > 1) {
        query += ` AND m.status = ANY($2::text[])`;
        queryParams.push(statuses as any);
      }
    }
    
    query += ' ORDER BY m.created_at DESC';
    
    const result = await pool.query(query, queryParams);
    
    res.json({
      missions: result.rows
    });
    
  } catch (error) {
    console.error('Get driver missions error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};
router.get('/missions', requireDriverAuth, getMissionsHandler);
chauffeurMissionsRouter.get('/', requireDriverAuth, getMissionsHandler);

// Accept mission (only the assigned driver can accept it).
//
// L'acceptation est le moment où le chauffeur démarre sa course vers le
// client : on fige donc le prix définitif à partir de sa position réelle
// (approche) et du trajet client → destination. Le client paie ensuite ce
// montant ; le chauffeur ne peut pas démarrer (`pickup_client`) avant.
const acceptMissionArgs: any[] = [requireDriverAuth,
  [
    // Position optionnelle : si l'app l'envoie, elle est utilisée en priorité
    // (elle vient d'être lue sur le téléphone, donc plus fiable que l'historique).
    body('lat').optional().isFloat({ min: -90, max: 90 }).withMessage('lat must be a valid latitude'),
    body('lng').optional().isFloat({ min: -180, max: 180 }).withMessage('lng must be a valid longitude'),
    validateRequest,
  ],
  async (req: Request, res: Response) => {
  try {
    const missionId = String(req.params.missionId);
    const driverId = getDriverIdentity(req)!.id;

    // Mission assignée à ce chauffeur (pending ou déjà acceptée).
    const missionResult = await pool.query(
      `SELECT id, client_id, status, price, price_finalized_at, market,
              pickup_address, destination_address, reservation_id,
              pickup_lat, pickup_lng, destination_lat, destination_lng,
              trip_distance_m, pricing_source
       FROM missions
       WHERE id = $1 AND driver_id = $2`,
      [missionId, driverId],
    );

    if (missionResult.rows.length === 0) {
      return res.status(404).json({ error: 'Mission not found or does not belong to this driver' });
    }

    const mission = missionResult.rows[0];

    // Idempotence : un nouvel appel (timeout réseau, clic double) ne doit pas
    // recalculer ni re-facturer une course déjà acceptée.
    if (mission.status === 'accepted') {
      return res.json({
        message: 'Mission already accepted',
        price: Number(mission.price ?? 0),
        priceFinalized: Boolean(mission.price_finalized_at),
        paymentState: 'pending_client',
      });
    }
    if (mission.status !== 'pending') {
      return res.status(409).json({
        error: "Cette mission n'est plus en attente d'acceptation",
        code: 'MISSION_NOT_PENDING',
      });
    }

    // Position la plus récente du chauffeur. Une position trop ancienne n'est
    // pas utilisée telle quelle : on tente d'abord de récupérer la position
    // réelle (voir ci-dessous), sinon l'approche n'est pas facturée.
    const maxAgeMs = getDriverLocationMaxAgeMs();
    const storedLocation = await loadLatestDriverLocation(driverId, maxAgeMs);

    const toLatLng = (lat: unknown, lng: unknown) => {
      if (lat === null || lat === undefined || lng === null || lng === undefined) return null;
      const point = { lat: Number(lat), lng: Number(lng) };
      return isValidLatLng(point) ? point : null;
    };

    // 1) Position fournie dans l'appel : c'est la plus fraîche possible, l'app
    //    vient de lire le GPS au moment où le chauffeur accepte.
    let driverLocation: Coordinates | null = toLatLng(req.body?.lat, req.body?.lng);
    let locationRefreshed = driverLocation !== null;

    if (driverLocation) {
      try {
        await locationTrackingApiService.updateDriverLocation(driverId, {
          latitude: driverLocation.lat,
          longitude: driverLocation.lng,
        });
      } catch (error) {
        console.warn('Save accept driver location error:', error);
      }
    } else {
      // 2) Position enregistrée encore fraîche.
      driverLocation = storedLocation.location;

      // 3) Position trop ancienne : on la redemande en direct au chauffeur
      //    connecté en WebSocket et on attend quelques secondes sa réponse.
      //    Passé ce délai, on ne facture pas d'approche plutôt que de facturer
      //    un trajet fantôme depuis un point où il n'est plus.
      const refetchTimeoutMs = getDriverLocationRefetchTimeoutMs();
      if (!driverLocation && refetchTimeoutMs > 0) {
        let refreshed: { latitude: number; longitude: number } | null = null;
        try {
          refreshed = await getTrackingService().requestDriverLocation(driverId, refetchTimeoutMs);
        } catch {
          // Service de tracking non initialisé (worker, tests) : on continue
          // sans position fraîche.
        }

        if (refreshed) {
          driverLocation = { lat: refreshed.latitude, lng: refreshed.longitude };
          locationRefreshed = true;
        } else {
          // La position a pu arriver par un autre canal (REST mission-tracking
          // pendant l'attente) : on relit l'historique.
          const afterRefetch = await loadLatestDriverLocation(driverId, maxAgeMs);
          driverLocation = afterRefetch.location;
          locationRefreshed = driverLocation !== null;
        }
      }
    }

    const pickup = toLatLng(mission.pickup_lat, mission.pickup_lng);
    const destination = toLatLng(mission.destination_lat, mission.destination_lng);
    const missionMarket = String(mission.market ?? storedLocation.market ?? 'CI').toUpperCase();

    let fare: TaxiFareQuote | null = null;
    if (pickup && destination) {
      fare = await calculateTaxiFare({
        driverLocation,
        pickup,
        destination,
        market: missionMarket,
      });
    } else {
      // Mission historique sans coordonnées : on réutilise la distance de
      // trajet déjà connue, sans approche.
      const tripMeters = Number(mission.trip_distance_m ?? 0);
      if (Number.isFinite(tripMeters) && tripMeters > 0) {
        fare = computeTaxiFare({
          approach: { distanceMeters: 0, durationSeconds: 0, source: 'unavailable' },
          trip: {
            distanceMeters: tripMeters,
            durationSeconds: 0,
            source: mission.pricing_source === 'osrm' ? 'osrm' : 'fallback',
          },
          market: missionMarket,
        });
      }
    }

    const finalPrice = fare ? fare.price : Math.max(0, Math.round(Number(mission.price ?? 0)));

    // Transition atomique : seule la première acceptation gagne.
    const accepted = await pool.query(
      `UPDATE missions
       SET status = 'accepted',
           price = $2,
           approach_distance_m = COALESCE($3, approach_distance_m),
           trip_distance_m = COALESCE($4, trip_distance_m),
           total_distance_m = COALESCE($5, total_distance_m),
           pricing_source = COALESCE($6, pricing_source),
           fare_breakdown = COALESCE($7::jsonb, fare_breakdown),
           price_finalized_at = now(),
           updated_at = now()
       WHERE id = $1 AND status = 'pending'`,
      [
        missionId,
        finalPrice,
        fare ? fare.approachDistanceMeters : null,
        fare ? fare.tripDistanceMeters : null,
        fare ? fare.totalDistanceMeters : null,
        fare ? fare.pricingSource : null,
        fare ? JSON.stringify(fare) : null,
      ],
    );

    if (accepted.rowCount === 0) {
      const current = await pool.query(
        'SELECT status, price, price_finalized_at FROM missions WHERE id = $1',
        [missionId],
      );
      const row = current.rows[0];
      if (row?.status === 'accepted') {
        return res.json({
          message: 'Mission already accepted',
          price: Number(row.price ?? 0),
          priceFinalized: Boolean(row.price_finalized_at),
          paymentState: 'pending_client',
        });
      }
      return res.status(409).json({
        error: "Cette mission n'est plus en attente d'acceptation",
        code: 'MISSION_NOT_PENDING',
      });
    }

    // Update driver availability
    await pool.query(
      'UPDATE drivers SET is_available = false, updated_at = now() WHERE id = $1',
      [driverId]
    );

    // Session de paiement du prix définitif (best-effort : un échec PawaPay ne
    // doit pas annuler l'acceptation — le client peut la relancer via
    // `POST /taxi-bookings/missions/:id/payment-session`).
    let paymentSession: Awaited<ReturnType<typeof createTaxiMissionPayment>> | null = null;
    if (finalPrice > 0) {
      try {
        paymentSession = await createTaxiMissionPayment({
          missionId,
          amountXof: finalPrice,
          market: missionMarket as MarketCode,
          clientId: String(mission.client_id),
          description: `Course taxi — ${mission.pickup_address} → ${mission.destination_address}`,
          returnPath: `/${missionMarket.toLowerCase()}/reservation/taxi?mission=${encodeURIComponent(missionId)}`,
        });
      } catch (paymentError) {
        console.error('Create taxi mission payment on accept error:', paymentError);
      }
    }
    
    // Send notification to client (final price, then payment)
    const clientResult = await pool.query(
      'SELECT id, device_token, email FROM clients WHERE id = (SELECT client_id FROM missions WHERE id = $1)',
      [missionId]
    );
    
    if (clientResult.rows.length > 0 && clientResult.rows[0].device_token) {
      await sendNotification(
        clientResult.rows[0].device_token,
        'Course acceptée',
        `Votre chauffeur a accepté la course. Prix définitif : ${finalPrice} XOF. Ouvrez l'application pour payer.`
      );
    }

    // Cloche + bannière de l'espace client : la notification persiste même si
    // le client n'est pas connecté au moment de l'acceptation.
    if (clientResult.rows.length > 0) {
      let roomId: string | null = null;
      let roomTitle: string | null = null;
      const reservationId = missionResult.rows[0].reservation_id as string | null;
      if (reservationId) {
        const resa = await pool.query(
          'SELECT room_id, room_title FROM reservations WHERE id = $1',
          [reservationId],
        );
        roomId = resa.rows[0]?.room_id ?? null;
        roomTitle = resa.rows[0]?.room_title ?? null;
      }
      void notifyClientTaxiAccepted({
        missionId,
        clientEmail: clientResult.rows[0].email,
        price: finalPrice,
        market: missionMarket,
        roomId,
        roomTitle,
      });
    }
    
    // Cycle de vie temps réel : abonnement tracking + événement mission_accepted
    const trackingService = getTrackingService();
    const clientIdFromMission = missionResult.rows[0].client_id as string;
    const clientSocket = trackingService.getClientSocket(clientIdFromMission);
    if (clientSocket) {
      await trackingService.subscribeClient(clientIdFromMission, clientSocket, driverId, missionId);
    }
    trackingService.broadcastToClient(clientIdFromMission, {
      type: 'mission_accepted',
      missionId,
      driverId,
      timestamp: new Date().toISOString(),
      price: finalPrice,
      priceFinalized: true,
    });
    
    res.json({
      message: 'Mission accepted successfully',
      price: finalPrice,
      priceFinalized: true,
      pricing: fare,
      approachDistanceMeters: fare?.approachDistanceMeters ?? null,
      tripDistanceMeters: fare?.tripDistanceMeters ?? null,
      totalDistanceMeters: fare?.totalDistanceMeters ?? null,
      // `true` quand une position fraîche a été obtenue (body ou relance WS) :
      // l'approche est alors facturée. `false` : approche non facturée.
      locationRefreshed,
      approachBilled: fare ? fare.approachDistanceMeters > 0 : false,
      paymentState: paymentSession ? 'checkout' : 'pending_client',
    });
    
  } catch (error) {
    console.error('Accept mission error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}
];
router.patch('/missions/:missionId/accept', ...acceptMissionArgs);
chauffeurMissionsRouter.patch('/:missionId/accept', ...acceptMissionArgs);

export default router;