import { Router, Request, Response, NextFunction } from 'express';
import { body } from 'express-validator';
import type { PoolClient } from 'pg';
import { validateRequest } from '../utils/validateRequest';
import { validateDriverProfileUpdate } from '../services/driverProfileRules';
import {
  DRIVER_DOCUMENT_MIME_TYPES,
  DRIVER_DOCUMENT_TYPES,
  documentObjectPath,
  isDriverDocumentType,
  shouldRequeueSuspendedDriver,
  signedDocumentUrl,
  type DriverDocumentType,
} from '../services/driverVerification';
import { hashPassword, comparePassword } from '../utils/password';
import { createToken } from '../utils/jwt';
import { issueDriverRefreshToken, rotateDriverRefreshToken, revokeDriverRefreshToken } from '../services/driverRefreshTokens';
import { uploadFiles, deleteFile } from '../utils/upload';
import { pool } from '../db/pool';
import { sendNotification } from '../services/notifications';
import { sendNotification as sendPushDirect } from '../utils/pushNotifications';
import { getTrackingService } from '../services/locationTracking';
import { expireStalePendingMissions } from '../services/taxiMissionExpiry';
import { locationTrackingApiService } from '../services/locationTrackingApi';
import { requireDriverAuth, requireDriverRegistrationAuth, requireDriverOrClerkAuth, getDriverIdentity } from '../middleware/driverAuth';
import { sendHttpError } from '../utils/httpError';
import {
  calculateTaxiFare,
  computeTaxiFare,
  getDriverLocationMaxAgeMs,
  getDriverLocationRefetchTimeoutMs,
  isValidLatLng,
  missionPricingSourceToLegSource,
  parseDriverLocation,
  type TaxiFareQuote,
} from '../services/taxiPricing';
import { createTaxiMissionPayment } from '../services/taxiPayment';
import { requestTaxiMissionRefund, summarizeTaxiRefund } from '../services/taxiRefund';
import { notifyClientTaxiAccepted } from '../services/clientNotifications';
import { attemptTaxiReassignment } from '../services/taxiReassignment';
import type { MarketCode } from '../config/markets';

const router = Router();
/** Surface client (`/api/client/tracking/drivers`) : position du chauffeur suivi. */
export const clientRouter = Router();
/** Surface chauffeur canonique */
export const chauffeurAuthRouter = Router();
export const chauffeurProfileRouter = Router();
export const chauffeurDocumentsRouter = Router();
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
      
      // Save verification documents (upsert : un seul document par type)
      await pool.query(
        `INSERT INTO driver_verification_documents (driver_id, type, file_path, status)
         VALUES
         ($1, 'face_photo', $2, 'pending'),
         ($1, 'driver_license', $3, 'pending'),
         ($1, 'carte_grise', $4, 'pending')
         ON CONFLICT (driver_id, type) DO UPDATE SET
           file_path = EXCLUDED.file_path,
           status = 'pending',
           rejection_reason = NULL,
           reviewed_by = NULL,
           reviewed_at = NULL,
           created_at = now()`,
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
      const refresh = await issueDriverRefreshToken(String(driver.id));
      
      res.json({
        message: 'Login successful',
        token,
        refreshToken: refresh.refreshToken,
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
      const refresh = await issueDriverRefreshToken(String(driver.id));
      
      res.json({
        message: 'Login successful',
        token,
        refreshToken: refresh.refreshToken,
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

// Refresh driver access token (session longue)
router.post('/auth/refresh',
  [
    body('refreshToken').notEmpty().withMessage('refreshToken is required'),
    validateRequest
  ],
  async (req: Request, res: Response) => {
    try {
      const refreshToken = String(req.body.refreshToken || '');
      const rotated = await rotateDriverRefreshToken(refreshToken);
      if (!rotated.ok) {
        return res.status(401).json({ error: 'Invalid or expired refresh token', code: 'REFRESH_INVALID' });
      }
      // ensure driver still exists/active
      const d = await pool.query('SELECT id, first_name, last_name, email, status, current_step FROM drivers WHERE id = $1', [rotated.driverId]);
      if (d.rows.length === 0) {
        return res.status(401).json({ error: 'Invalid or expired refresh token', code: 'REFRESH_INVALID' });
      }
      const driver = d.rows[0];
      if (driver.status !== 'verified' && driver.status !== 'active') {
        return res.status(403).json({ error: 'Account not verified' });
      }
      const token = createToken({ id: driver.id, email: driver.email, role: 'driver' });
      return res.json({
        token,
        refreshToken: rotated.refreshToken,
        driver: {
          id: driver.id,
          firstName: driver.first_name,
          lastName: driver.last_name,
          email: driver.email,
          status: driver.status,
          currentStep: driver.current_step,
        },
      });
    } catch (error) {
      console.error('Driver refresh token error:', error);
      return res.status(500).json({ error: 'Internal server error' });
    }
  }
);

router.post('/auth/logout',
  [body('refreshToken').optional().isString(), validateRequest],
  async (req: Request, res: Response) => {
    try {
      const refreshToken = String(req.body.refreshToken || '');
      if (refreshToken) await revokeDriverRefreshToken(refreshToken);
      return res.json({ ok: true });
    } catch (error) {
      console.error('Driver logout error:', error);
      return res.status(500).json({ error: 'Internal server error' });
    }
  }
);

// Get driver profile (own profile only)
const getProfileHandler = async (req: Request, res: Response) => {
  try {
    const driverId = getDriverIdentity(req)!.id;
    
    const result = await pool.query(
      `SELECT d.id, d.first_name, d.last_name, d.email, d.phone_number, d.address, 
              d.status, d.suspension_source, d.current_step, d.balance, d.is_available, d.is_online,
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
    
    // Get latest verification document per type (cohérent avec /documents)
    const verificationResult = await pool.query(
      `SELECT DISTINCT ON (type) type, status, file_path
       FROM driver_verification_documents
       WHERE driver_id = $1
       ORDER BY type, created_at DESC, id DESC`,
      [driverId]
    );

    // Photo de profil : document face_photo, servie via URL signée
    const faceDoc = verificationResult.rows.find((d: any) => d.type === 'face_photo');
    const avatarUrl = faceDoc?.file_path ? signedDocumentUrl(String(faceDoc.file_path)) : null;
    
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
    return sendHttpError(res, error, 'Internal server error');
  }
};
router.get('/profile', requireDriverAuth, getProfileHandler);
chauffeurProfileRouter.get('/', requireDriverAuth, getProfileHandler);

// Update own profile (personal information)
const patchProfileHandler = async (req: Request, res: Response) => {
  try {
    const driverId = getDriverIdentity(req)!.id;
    const parsed = validateDriverProfileUpdate(req.body);
    if (!parsed.ok) {
      return res.status(400).json({ error: parsed.error });
    }
    const input = parsed.updates;

    if (input.email) {
      const existing = await pool.query(
        `SELECT id::text FROM drivers WHERE lower(email) = lower($1) AND id <> $2
         UNION
         SELECT id::text FROM clients WHERE lower(email) = lower($1)
         LIMIT 1`,
        [input.email, driverId],
      );
      if (existing.rows.length > 0) {
        return res.status(409).json({ error: 'Cet email est déjà utilisé.', code: 'EMAIL_ALREADY_EXISTS' });
      }
    }

    const fieldMap: Record<keyof typeof input, string> = {
      firstName: 'first_name',
      lastName: 'last_name',
      email: 'email',
      phoneNumber: 'phone_number',
      address: 'address',
    };

    const updates: string[] = [];
    const values: unknown[] = [];
    for (const [key, column] of Object.entries(fieldMap)) {
      const value = input[key as keyof typeof input];
      if (value === undefined) continue;
      values.push(value);
      updates.push(`${column} = $${values.length}`);
    }

    values.push(driverId);
    const result = await pool.query(
      `UPDATE drivers
       SET ${updates.join(', ')}, updated_at = now()
       WHERE id = $${values.length}
       RETURNING id, first_name, last_name, email, phone_number, address, status,
                 suspension_source, current_step, balance, is_available, is_online, updated_at`,
      values,
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Driver not found' });
    }

    return res.json({ message: 'Profil mis à jour.', driver: result.rows[0] });
  } catch (error: any) {
    if (error?.code === '23505') {
      return res.status(409).json({ error: 'Cet email est déjà utilisé.', code: 'EMAIL_ALREADY_EXISTS' });
    }
    console.error('Update driver profile error:', error);
    return sendHttpError(res, error, 'Internal server error');
  }
};
router.patch('/profile', requireDriverAuth, patchProfileHandler);
chauffeurProfileRouter.patch('/', requireDriverAuth, patchProfileHandler);

// ── Vérification documents chauffeur ─────────────────────────────────────────
function toPublicDriverDocument(row: any, opts: { includeFilePath?: boolean } = {}) {
  const doc = {
    id: row.id,
    type: row.type,
    status: row.status,
    rejection_reason: row.rejection_reason ?? null,
    reviewed_at: row.reviewed_at ?? null,
    created_at: row.created_at ?? null,
    signedUrl: signedDocumentUrl(row.file_path),
  };
  return opts.includeFilePath ? { ...doc, file_path: row.file_path } : doc;
}

const getDriverDocumentsHandler = async (req: Request, res: Response) => {
  try {
    const driverId = getDriverIdentity(req)!.id;

    const driverResult = await pool.query(
      'SELECT id, status, suspension_source FROM drivers WHERE id = $1',
      [driverId],
    );
    if (driverResult.rows.length === 0) {
      return res.status(404).json({ error: 'Driver not found' });
    }

    const result = await pool.query(
      `SELECT DISTINCT ON (type) id, type, file_path, status, rejection_reason, reviewed_by, reviewed_at, created_at
       FROM driver_verification_documents
       WHERE driver_id = $1
       ORDER BY type, created_at DESC, id DESC`,
      [driverId],
    );

    const documents = result.rows
      .map((row: any) => toPublicDriverDocument(row))
      .sort(
        (a, b) =>
          DRIVER_DOCUMENT_TYPES.indexOf(a.type as DriverDocumentType) -
          DRIVER_DOCUMENT_TYPES.indexOf(b.type as DriverDocumentType),
      );

    return res.json({
      documents,
      verificationDocuments: documents.map((doc) => ({ type: doc.type, status: doc.status })),
      driverStatus: driverResult.rows[0].status,
      suspensionSource: driverResult.rows[0].suspension_source ?? null,
    });
  } catch (error) {
    console.error('Get driver documents error:', error);
    return sendHttpError(res, error, 'Internal server error');
  }
};

const validateDriverDocumentType = (req: Request, res: Response, next: NextFunction) => {
  if (!isDriverDocumentType(req.params.type)) {
    res.status(400).json({ error: 'Type de document invalide.' });
    return;
  }
  next();
};

const driverDocumentUpload = uploadFiles('verification-docs', 1, {
  allowedMimeTypes: DRIVER_DOCUMENT_MIME_TYPES,
}).any();

/** Convertit les erreurs multer (taille, format, nombre de fichiers) en 4xx explicites. */
const uploadDriverDocument = (req: Request, res: Response, next: NextFunction) => {
  driverDocumentUpload(req, res, (err: any) => {
    if (!err) {
      next();
      return;
    }
    if (err?.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({ error: 'Fichier trop volumineux (5 Mo maximum).', code: err.code });
      return;
    }
    if (err?.name === 'MulterError') {
      res.status(400).json({ error: 'Envoi de fichier invalide.', code: err.code });
      return;
    }
    if (typeof err?.status === 'number' && err.status >= 400 && err.status < 500) {
      res.status(err.status).json({ error: err.message || 'Fichier invalide.', code: err.code });
      return;
    }
    next(err);
  });
};

const replaceDriverDocumentHandler = async (req: Request, res: Response) => {
  let uploadedRel: string | null = null;
  let oldRelToDelete: string | null = null;
  let persisted = false;
  let client: PoolClient | null = null;
  let saved: any = null;
  let driverStatus: string | null = null;
  let suspensionSource: string | null = null;
  let responseMessage = 'Document remplacé. Il sera vérifié à nouveau.';

  try {
    const driverId = getDriverIdentity(req)!.id;
    const type = req.params.type as DriverDocumentType;

    const files = Array.isArray(req.files)
      ? (req.files as Express.Multer.File[])
      : req.file
        ? [req.file]
        : [];
    const file = files[0];
    if (!file) {
      return res.status(400).json({ error: 'Fichier requis.' });
    }
    uploadedRel = documentObjectPath(file.path) || file.filename;

    client = await pool.connect();
    await client.query('BEGIN');

    // Verrouille la ligne chauffeur : deux remplacements simultanés sont
    // sérialisés et la transition de statut reste cohérente avec le document.
    const driverResult = await client.query(
      'SELECT id, status, suspension_source FROM drivers WHERE id = $1 FOR UPDATE',
      [driverId],
    );
    if (driverResult.rows.length === 0) {
      await client.query('ROLLBACK');
      client.release();
      client = null;
      await deleteFile('verification-docs', uploadedRel).catch(() => false);
      return res.status(404).json({ error: 'Driver not found' });
    }

    const existing = await client.query(
      `SELECT id, file_path
       FROM driver_verification_documents
       WHERE driver_id = $1 AND type = $2
       ORDER BY created_at DESC, id DESC
       LIMIT 1
       FOR UPDATE`,
      [driverId, type],
    );

    const oldPath = existing.rows[0]?.file_path ?? null;
    if (existing.rows[0]) {
      const updated = await client.query(
        `UPDATE driver_verification_documents
         SET file_path = $1,
             status = 'pending',
             rejection_reason = NULL,
             reviewed_by = NULL,
             reviewed_at = NULL,
             created_at = now()
         WHERE id = $2
         RETURNING id, type, file_path, status, rejection_reason, reviewed_by, reviewed_at, created_at`,
        [file.path, existing.rows[0].id],
      );
      saved = updated.rows[0];
    } else {
      const inserted = await client.query(
        `INSERT INTO driver_verification_documents (driver_id, type, file_path, status)
         VALUES ($1, $2, $3, 'pending')
         RETURNING id, type, file_path, status, rejection_reason, reviewed_by, reviewed_at, created_at`,
        [driverId, type, file.path],
      );
      saved = inserted.rows[0];
    }

    if (oldPath && oldPath !== file.path) {
      oldRelToDelete = documentObjectPath(String(oldPath));
    }

    driverStatus = String(driverResult.rows[0].status);
    suspensionSource = (driverResult.rows[0].suspension_source as string | null) ?? null;
    const previousStatus = driverStatus;

    if (shouldRequeueSuspendedDriver(driverStatus, suspensionSource)) {
      await client.query(
        `UPDATE drivers
         SET status = 'pending_verification', suspension_source = NULL, updated_at = now()
         WHERE id = $1`,
        [driverId],
      );
      driverStatus = 'pending_verification';
      suspensionSource = null;
    }

    await client.query('COMMIT');
    persisted = true;

    if (driverStatus === 'suspended') {
      responseMessage =
        'Document transmis. La suspension de votre compte reste active jusqu’à décision de l’équipe.';
    } else if (shouldRequeueSuspendedDriver(previousStatus, (driverResult.rows[0].suspension_source as string | null) ?? null)) {
      responseMessage = 'Document transmis. Votre compte est de nouveau en cours de vérification.';
    }
  } catch (error) {
    if (client) {
      await client.query('ROLLBACK').catch(() => undefined);
    }
    if (uploadedRel && !persisted) {
      await deleteFile('verification-docs', uploadedRel).catch(() => false);
    }
    console.error('Replace driver document error:', error);
    return sendHttpError(res, error, 'Internal server error');
  } finally {
    client?.release();
  }

  if (oldRelToDelete) {
    await deleteFile('verification-docs', oldRelToDelete).catch(() => false);
  }

  return res.json({
    message: responseMessage,
    document: toPublicDriverDocument(saved),
    driverStatus,
    suspensionSource,
  });
};

router.get('/documents', requireDriverAuth, getDriverDocumentsHandler);
router.post(
  '/documents/:type',
  requireDriverAuth,
  validateDriverDocumentType,
  uploadDriverDocument,
  replaceDriverDocumentHandler,
);
chauffeurDocumentsRouter.get('/', requireDriverAuth, getDriverDocumentsHandler);
chauffeurDocumentsRouter.post(
  '/:type',
  requireDriverAuth,
  validateDriverDocumentType,
  uploadDriverDocument,
  replaceDriverDocumentHandler,
);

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

const pushTestHandler = async (req: Request, res: Response) => {
  try {
    const driverId = getDriverIdentity(req)!.id;
    const r = await pool.query('SELECT device_token FROM drivers WHERE id = $1', [driverId]);
    const token = String(r.rows[0]?.device_token || '').trim();
    if (!token) return res.status(400).json({ error: 'NO_DEVICE_TOKEN', message: 'Aucun token push enregistré pour ce chauffeur.' });
    const result = await sendPushDirect(token, 'Test notification Linkehoo', 'Votre configuration push chauffeur fonctionne.', { type: 'push_test' });
    return res.json({ success: result.success, error: result.error || null, invalidToken: result.invalidToken || false });
  } catch (error) {
    console.error('Push test error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
};
router.post('/push-test', requireDriverAuth, pushTestHandler);
chauffeurProfileRouter.post('/push-test', requireDriverAuth, pushTestHandler);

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
    return sendHttpError(res, error, 'Internal server error');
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
// Surface client (/api/client/tracking/drivers/:driverId/location) - garde acteur d?j? appliqu?e
clientRouter.get('/:driverId/location', getDriverLocationHandler);
// Get driver missions (own missions only)
const EXPIRED_CANCEL_REASONS = ['expired', 'timeout', 'mission_timeout', 'dispatch_timeout', 'payment_timeout'] as const;
const ALLOWED_MISSION_BUCKETS = new Set(['completed', 'cancelled', 'expired'] as const);
type MissionBucket = 'completed' | 'cancelled' | 'expired';

function isExpiredMissionSql(reasonExpr: string, reasonsParam: string): string {
  return `(${reasonExpr} = ANY(${reasonsParam}::text[]) OR COALESCE(${reasonExpr},'') ILIKE '%expired%' OR COALESCE(${reasonExpr},'') ILIKE '%timeout%')`;
}

function encodeMissionCursor(dateIso: string, id: string): string {
  return Buffer.from(`${dateIso}|${id}`, 'utf8').toString('base64url');
}

function decodeMissionCursor(cursor: string): { dateIso: string; id: string } | null {
  try {
    const raw = Buffer.from(cursor, 'base64url').toString('utf8');
    const sep = raw.lastIndexOf('|');
    if (sep <= 0) return null;
    const dateIso = raw.slice(0, sep);
    const id = raw.slice(sep + 1);
    if (!id) return null;
    const d = new Date(dateIso);
    if (Number.isNaN(d.getTime())) return null;
    return { dateIso: d.toISOString(), id };
  } catch {
    return null;
  }
}

const getMissionsHandler = async (req: Request, res: Response) => {
  try {
    const driverId = getDriverIdentity(req)!.id;
    try {
      await expireStalePendingMissions();
    } catch (e) { console.warn('expire missions error:', e); }
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const bucketRaw = typeof req.query.bucket === 'string' ? req.query.bucket : undefined;
    const bucket: MissionBucket | undefined = bucketRaw && ALLOWED_MISSION_BUCKETS.has(bucketRaw as MissionBucket)
      ? (bucketRaw as MissionBucket)
      : undefined;
    const limitRaw = typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;
    const cursorRaw = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
    const limit = Number.isFinite(limitRaw) ? Math.min(50, Math.max(1, Math.floor(limitRaw as number))) : undefined;

    const where: string[] = ['m.driver_id = $1'];
    const params: any[] = [driverId];
    const add = (value: any) => {
      params.push(value);
      return `$${params.length}`;
    };

    // Le frontend envoie `status=accepted,in_progress` : accepter une liste
    // séparée par des virgules, et garder le cas d'un statut unique.
    if (status) {
      const statuses = status
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);
      if (statuses.length === 1) {
        where.push(`m.status = ${add(statuses[0])}`);
      } else if (statuses.length > 1) {
        where.push(`m.status = ANY(${add(statuses)}::text[])`);
      }
    }

    if (bucket === 'completed') {
      where.push(`m.status = 'completed'`);
    } else if (bucket === 'expired' || bucket === 'cancelled') {
      const expiredReasonParam = add(EXPIRED_CANCEL_REASONS as unknown as string[]);
      const expiredCond = isExpiredMissionSql('m.cancelled_reason', expiredReasonParam);
      where.push(`m.status = 'cancelled'`);
      where.push(bucket === 'expired' ? expiredCond : `NOT ${expiredCond}`);
    }

    const sortExpr = `COALESCE(m.completed_at, m.cancelled_at, m.created_at)`;
    if (cursorRaw) {
      const cursor = decodeMissionCursor(cursorRaw);
      if (cursor) {
        where.push(`(${sortExpr} < ${add(cursor.dateIso)}::timestamptz OR (${sortExpr} = ${add(cursor.dateIso)}::timestamptz AND m.id::text < ${add(cursor.id)}))`);
      }
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const query = `
      SELECT m.id, m.status, m.pickup_address, m.destination_address, m.price, 
             m.is_paid, m.price_finalized_at, m.created_at, m.completed_at, m.cancelled_at, m.actions,
             m.cancelled_reason, m.refund_status,
             m.pickup_lat, m.pickup_lng, m.destination_lat, m.destination_lng,
             c.prenom as client_first_name, c.nom as client_last_name,
             COALESCE(NULLIF(m.client_phone_number, ''), c.telephone) as client_phone_number,
             (
               COALESCE(m.price_finalized_at, m.updated_at, m.created_at)
               + make_interval(mins => GREATEST(1, COALESCE(
                   (SELECT t.payment_timeout_minutes FROM taxi_market_settings t WHERE t.market = m.market),
                   15
                 )))
             ) AS payment_timeout_at,
             ${sortExpr} AS history_sort_at
      FROM missions m
      JOIN clients c ON m.client_id = c.id
      ${whereSql}
      ORDER BY ${sortExpr} DESC, m.id DESC
      ${limit ? `LIMIT ${add(limit + 1)}` : ''}
    `;

    const result = await pool.query(query, params);
    let rows = result.rows as any[];
    let hasMore = false;
    let nextCursor: string | null = null;
    if (limit && rows.length > limit) {
      hasMore = true;
      rows = rows.slice(0, limit);
    }
    if (hasMore && rows.length > 0) {
      const last = rows[rows.length - 1];
      const dateIso = new Date(last.history_sort_at || last.completed_at || last.cancelled_at || last.created_at).toISOString();
      nextCursor = encodeMissionCursor(dateIso, String(last.id));
    }
    if (!hasMore || !nextCursor) {
      hasMore = false;
      nextCursor = null;
    }

    // Counts for the driver's history tabs (independent of pagination/filter).
    const countsExpiredCond = isExpiredMissionSql('cancelled_reason', '$2');
    const countsResult = await pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'completed')::int AS completed,
         COUNT(*) FILTER (WHERE status = 'cancelled' AND ${countsExpiredCond})::int AS expired,
         COUNT(*) FILTER (WHERE status = 'cancelled' AND NOT ${countsExpiredCond})::int AS cancelled
       FROM missions
       WHERE driver_id = $1`,
      [driverId, EXPIRED_CANCEL_REASONS],
    );
    const countsRow = countsResult.rows[0] || {};

    res.json({
      missions: rows.map(({ history_sort_at: _history_sort_at, ...row }) => row),
      counts: {
        completed: Number(countsRow.completed || 0),
        cancelled: Number(countsRow.cancelled || 0),
        expired: Number(countsRow.expired || 0),
      },
      ...(limit ? { nextCursor, hasMore, limit } : {}),
    });
  } catch (error) {
    console.error('Get driver missions error:', error);
    return sendHttpError(res, error, 'Internal server error');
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
            // Conserver la source réelle de la mission (google/ors/osrm/...) au
            // lieu de tout replier sur 'fallback' — une course tarifiée par
            // Google doit rester traçable comme 'google'.
            source: missionPricingSourceToLegSource(mission.pricing_source),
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
          description: `Course taxi - ${mission.pickup_address} -> ${mission.destination_address}`,
          returnPath: `/${missionMarket.toLowerCase()}/reservation/taxi?mission=${encodeURIComponent(missionId)}`,
        });
      } catch (paymentError) {
        console.error('[taxi] create payment session on accept failed', { missionId, driverId, finalPrice, error: paymentError });
      }
    }
    if (finalPrice > 0 && !paymentSession) {
      console.warn('[taxi] mission accepted without payment session', { missionId, driverId, finalPrice, market: missionMarket });
    }
    console.info('[taxi] mission accepted', { missionId, driverId, finalPrice, locationRefreshed, approachBilled: fare ? fare.approachDistanceMeters > 0 : false, paymentState: paymentSession ? 'checkout' : 'pending_client' });
    try {
      await pool.query(
        `INSERT INTO mission_dispatch_events (mission_id, driver_id, event_type, reason, meta) VALUES ($1,$2,'accepted',NULL,$3::jsonb)`,
        [missionId, driverId, JSON.stringify({
          finalPrice,
          locationRefreshed,
          approachBilled: fare ? fare.approachDistanceMeters > 0 : false,
          paymentState: paymentSession ? 'checkout' : 'pending_client',
        })],
      );
    } catch (eventErr) {
      console.warn('[taxi] accept event insert failed:', eventErr);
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
    return sendHttpError(res, error, 'Internal server error');
  }
}
];
// Decline mission (assigned driver only). Re-dispatch to another driver when possible.
const declineMissionHandler = async (req: Request, res: Response) => {
  try {
    const missionId = String(req.params.missionId);
    const driverId = getDriverIdentity(req)!.id;
    const reason = typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim().slice(0, 200) : null;

    const missionResult = await pool.query(
      `SELECT id, client_id, status, market, pickup_address, destination_address, price, driver_id, vehicle_id, declined_driver_ids, dispatch_attempts, pickup_lat, pickup_lng
       FROM missions WHERE id = $1 AND driver_id = $2`,
      [missionId, driverId]
    );
    if (missionResult.rows.length === 0) {
      return res.status(404).json({ error: 'Mission not found or does not belong to this driver' });
    }
    const mission = missionResult.rows[0];
    if (mission.status !== 'pending') {
      return res.status(409).json({ error: "Cette mission n'est plus en attente", code: 'MISSION_NOT_PENDING' });
    }

    await pool.query(
      `UPDATE missions
       SET declined_driver_ids = (SELECT ARRAY(SELECT DISTINCT e FROM unnest(COALESCE(declined_driver_ids, '{}') || ARRAY[$2]::text[]) e)),
           driver_id = NULL,
           vehicle_id = NULL,
           dispatch_attempts = COALESCE(dispatch_attempts, 0) + 1,
           redispatch_attempted_at = now(),
           last_decline_reason = $3,
           updated_at = now()
       WHERE id = $1 AND driver_id = $2 AND status = 'pending'`,
      [missionId, driverId, reason]
    );

    try {
      await pool.query(
        `INSERT INTO mission_dispatch_events (mission_id, driver_id, event_type, reason, meta) VALUES ($1,$2,'declined',$3,$4::jsonb)`,
        [missionId, driverId, reason, JSON.stringify({ market: mission.market || null })]
      );
    } catch (e) { console.warn('[taxi] decline event insert failed:', e); }

    await pool.query('UPDATE drivers SET is_available = true, updated_at = now() WHERE id = $1', [driverId]);

    const maxAttempts = 5;
    const attempts = Number(mission.dispatch_attempts || 0);
    const replacement = await attemptTaxiReassignment({
      mission,
      excludeDriverId: driverId,
      via: 'decline',
    });
    const reassigned = replacement.reassigned;

    if (!reassigned) {
      try {
        await pool.query(
          `INSERT INTO mission_dispatch_events (mission_id, driver_id, event_type, reason, meta) VALUES ($1,$2,'dispatch_pending',NULL,$3::jsonb)`,
          [missionId, driverId, JSON.stringify({ attempts: attempts + 1, maxAttempts })]
        );
      } catch {}
    }
    console.info('[taxi] mission declined', { missionId, driverId, reassigned, reason: reason || null, attempts: attempts + 1 });
    return res.json({
      success: true,
      message: reassigned ? 'Mission refusée et réassignée.' : (attempts + 1 >= maxAttempts ? 'Mission refusée. Aucun autre chauffeur disponible pour le moment.' : 'Mission refusée. En attente de réassignation.'),
      reassigned,
    });
  } catch (error) {
    console.error('Decline mission error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
};

router.patch('/missions/:missionId/decline', requireDriverAuth, declineMissionHandler);
chauffeurMissionsRouter.patch('/:missionId/decline', requireDriverAuth, declineMissionHandler);

// Driver cancel mission (assigned driver, before completion)
const cancelMissionHandler = async (req: Request, res: Response) => {
  try {
    const missionId = String(req.params.missionId);
    const driverId = getDriverIdentity(req)!.id;
    const reason = typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim().slice(0, 200) : null;

    const missionResult = await pool.query(
      `SELECT id, client_id, status, pickup_address, destination_address, driver_id,
              is_paid, payment_reference, price, refund_status,
              market, pickup_lat, pickup_lng, declined_driver_ids, dispatch_attempts
         FROM missions
        WHERE id = $1 AND driver_id = $2`,
      [missionId, driverId]
    );
    if (missionResult.rows.length === 0) {
      return res.status(404).json({ error: 'Mission not found or does not belong to this driver' });
    }
    const mission = missionResult.rows[0];

    // Rejeu d'une annulation déjà faite : réponse stable sans double effet.
    if (mission.status === 'cancelled') {
      return res.json({
        success: true,
        message: 'Mission déjà annulée.',
        idempotent: true,
        refund: { state: mission.refund_status || (mission.is_paid ? 'requested' : 'none') },
      });
    }
    if (!['pending', 'accepted', 'in_progress'].includes(String(mission.status))) {
      return res.status(409).json({ error: "Cette mission ne peut plus être annulée", code: 'MISSION_NOT_CANCELLABLE' });
    }
    const wasInProgress = mission.status === 'in_progress';
    const shouldReassignInsteadOfCancel =
      mission.status === 'pending' || (mission.status === 'accepted' && !mission.is_paid);

    // P1.6 : un chauffeur qui annule une course non payée ne doit pas faire
    // perdre la course au client -> on réassigne (comme un refus).
    if (shouldReassignInsteadOfCancel) {
      await pool.query(
        `UPDATE missions
            SET declined_driver_ids = (SELECT ARRAY(SELECT DISTINCT e FROM unnest(COALESCE(declined_driver_ids, '{}') || ARRAY[$2]::text[]) e)),
                driver_id = NULL,
                vehicle_id = NULL,
                status = 'pending',
                dispatch_attempts = COALESCE(dispatch_attempts, 0) + 1,
                last_decline_reason = $3,
                dispatched_at = now(),
                redispatch_attempted_at = now(),
                updated_at = now()
          WHERE id = $1 AND driver_id = $2 AND status IN ('pending','accepted')`,
        [missionId, driverId, reason || 'driver_cancelled']
      );

      try {
        await pool.query(
          `INSERT INTO mission_dispatch_events (mission_id, driver_id, event_type, reason, meta) VALUES ($1,$2,'declined',$3,$4::jsonb)`,
          [missionId, driverId, reason || 'driver_cancelled', JSON.stringify({ market: mission.market || null, previousStatus: mission.status, via: 'cancel' })]
        );
      } catch (e) { console.warn('[taxi] cancel->decline event insert failed:', e); }

      await pool.query(
        `UPDATE drivers d
            SET is_available = true, updated_at = now()
          WHERE d.id = $1
            AND NOT EXISTS (
              SELECT 1 FROM missions m
               WHERE m.driver_id = d.id AND m.id <> $2
                 AND m.status IN ('pending','accepted','in_progress')
            )`,
        [driverId, missionId],
      );

      const maxAttempts = 5;
      const attempts = Number(mission.dispatch_attempts || 0);
      const replacement = await attemptTaxiReassignment({
        mission,
        excludeDriverId: driverId,
        via: 'cancel',
      });
      const reassigned = replacement.reassigned;

      if (!reassigned) {
        try {
          await pool.query(
            `INSERT INTO mission_dispatch_events (mission_id, driver_id, event_type, reason, meta) VALUES ($1,$2,'dispatch_pending',NULL,$3::jsonb)`,
            [missionId, driverId, JSON.stringify({ attempts: attempts + 1, maxAttempts, via: 'cancel' })]
          );
        } catch {}
      }

      console.info('[taxi] mission cancelled by driver -> reassigned flow', {
        missionId,
        driverId,
        previousStatus: mission.status,
        reassigned,
        reason: reason || null,
      });
      return res.json({
        success: true,
        reassigned,
        message: reassigned
          ? 'Mission annulée et réassignée à un autre chauffeur.'
          : 'Mission annulée. Recherche d’un autre chauffeur en cours.',
        refund: { state: 'none' },
      });
    }

    const updated = await pool.query(
      `UPDATE missions
       SET status = 'cancelled', cancelled_reason = $3, cancelled_at = now(), updated_at = now()
       WHERE id = $1 AND driver_id = $2 AND status IN ('pending','accepted','in_progress')
       RETURNING id, is_paid`,
      [missionId, driverId, reason || 'driver_cancelled']
    );
    if ((updated.rowCount ?? 0) === 0) {
      return res.status(409).json({ error: 'Annulation impossible', code: 'MISSION_NOT_CANCELLABLE' });
    }
    const cancelledRow = updated.rows[0] as { id: string; is_paid?: boolean | null } | undefined;
    const wasPaid =
      cancelledRow?.is_paid === undefined ? Boolean(mission.is_paid) : Boolean(cancelledRow.is_paid);

    // Ne libère le chauffeur que s'il n'a pas d'autre mission active.
    await pool.query(
      `UPDATE drivers d
          SET is_available = true, updated_at = now()
        WHERE d.id = $1
          AND NOT EXISTS (
            SELECT 1 FROM missions m
             WHERE m.driver_id = d.id AND m.id <> $2
               AND m.status IN ('pending','accepted','in_progress')
          )`,
      [driverId, missionId],
    );

    try {
      await pool.query(
        `INSERT INTO mission_dispatch_events (mission_id, driver_id, event_type, reason, meta) VALUES ($1,$2,'cancelled',$3,$4::jsonb)`,
        [missionId, driverId, reason, JSON.stringify({ by: 'driver', previousStatus: mission.status })]
      );
    } catch (e) { console.warn('[taxi] cancel event insert failed:', e); }

    // Décision métier : une annulation chauffeur EN COURS DE COURSE est un
    // incident (le client est remboursé intégralement, le chauffeur est signalé).
    // On trace l'incident de façon dédupliquée pour le back-office.
    if (wasInProgress) {
      try {
        await pool.query(
          `INSERT INTO mission_dispatch_events (mission_id, driver_id, event_type, reason, meta)
           SELECT $1, $2, 'incident', 'driver_cancelled_in_progress', $3::jsonb
            WHERE NOT EXISTS (
              SELECT 1 FROM mission_dispatch_events
               WHERE mission_id = $1
                 AND event_type = 'incident'
                 AND reason = 'driver_cancelled_in_progress'
            )`,
          [
            missionId,
            driverId,
            JSON.stringify({ by: 'driver', previousStatus: mission.status, refund: wasPaid ? 'full' : 'none' }),
          ],
        );
      } catch (incidentErr) {
        console.warn('[taxi] driver in_progress incident insert failed:', incidentErr);
      }
    }

    // Course déjà payée : remboursement intégral (le chauffeur est responsable
    // de l'annulation). Une erreur technique n'empêche pas l'annulation : elle
    // est exposée dans la réponse pour reprise (P0.5).
    let refund: ReturnType<typeof summarizeTaxiRefund> = { state: 'none' };
    if (wasPaid) {
      try {
        const outcome = await requestTaxiMissionRefund(missionId, {
          reason: 'platform_cancellation',
          reasonDetails: wasInProgress
            ? 'Annulation par le chauffeur en cours de course'
            : 'Annulation par le chauffeur',
          requestedBy: `driver:${driverId}`,
        });
        refund = summarizeTaxiRefund(outcome);
      } catch (refundErr) {
        console.error('[taxi] driver cancel refund failed:', refundErr);
        refund = { state: 'failed', reason: 'refund_request_failed' };
      }
    }

    try {
      const clientResult = await pool.query('SELECT device_token FROM clients WHERE id = $1', [mission.client_id]);
      const clientToken = clientResult.rows[0]?.device_token;
      if (clientToken) {
        const body =
          refund.state === 'failed'
            ? `La course de ${mission.pickup_address} à ${mission.destination_address} a été annulée. Le remboursement sera traité par le support.`
            : `La course de ${mission.pickup_address} à ${mission.destination_address} a été annulée. Veuillez relancer une demande.`;
        await sendNotification(
          String(clientToken),
          'Course annulée par le chauffeur',
          body,
          { type: 'mission_cancelled', missionId }
        );
      }
    } catch (notifyErr) {
      console.warn('[taxi] cancel client notify error:', notifyErr);
    }

    try {
      const tracking = getTrackingService();
      tracking.broadcastToClient(String(mission.client_id), {
        type: 'mission_cancelled',
        missionId,
        by: 'driver',
        timestamp: new Date().toISOString(),
      });
      tracking.removeSubscriptionForMission(String(mission.client_id), missionId);
    } catch {
      // service temps réel non initialisé : la notification push suffit
    }

    console.info('[taxi] mission cancelled by driver', {
      missionId,
      driverId,
      reason: reason || null,
      inProgress: wasInProgress,
      incident: wasInProgress ? 'driver_cancelled_in_progress' : null,
      refund: refund.state,
    });
    return res.json({ success: true, message: 'Mission annulée.', refund });
  } catch (error) {
    console.error('Cancel mission error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
};

router.patch('/missions/:missionId/cancel', requireDriverAuth, cancelMissionHandler);
chauffeurMissionsRouter.patch('/:missionId/cancel', requireDriverAuth, cancelMissionHandler);


router.patch('/missions/:missionId/accept', ...acceptMissionArgs);
chauffeurMissionsRouter.patch('/:missionId/accept', ...acceptMissionArgs);

export default router;