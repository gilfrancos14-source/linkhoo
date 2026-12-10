import { Router, Request, Response } from 'express';
import { body, query } from 'express-validator';
import { validateRequest } from '../utils/validateRequest';
import { hashPassword, comparePassword } from '../utils/password';
import { createToken } from '../utils/jwt';
import { uploadFiles } from '../utils/upload';
import { pool } from '../db/pool';
import { getSignedObjectUrl } from '../db/storage';
import { sendNotification } from '../services/notifications';
import { getTrackingService } from '../services/locationTracking';
import { requireDriverAuth, requireDriverRegistrationAuth, requireDriverOrClerkAuth, getDriverIdentity } from '../middleware/driverAuth';

const router = Router();

// Driver registration step 1
router.post('/register-step-1',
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
router.post('/register-step-2',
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
router.post('/register-step-3',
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
router.post('/login',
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
router.post('/login/phone',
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
router.get('/profile', requireDriverAuth, async (req: Request, res: Response) => {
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
});

// Save driver push/device token
router.patch('/device-token', requireDriverAuth, async (req: Request, res: Response) => {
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
});

// Update driver availability (own status only)
router.patch('/availability', requireDriverAuth, async (req: Request, res: Response) => {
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
});

// Position actuelle d'un chauffeur (utilisée par la carte de suivi client).
// Sécurisée : chauffeur authentifié (lui-même uniquement) ou client authentifié
// (Clerk) engagé dans une mission avec ce chauffeur. Plus d'accès public.
router.get('/:driverId/location', requireDriverOrClerkAuth, async (req: Request, res: Response) => {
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
});

// Get driver missions (own missions only)
router.get('/missions', requireDriverAuth, async (req: Request, res: Response) => {
  try {
    const driverId = getDriverIdentity(req)!.id;
    const status = req.query.status as string;
    
    let query = `
      SELECT m.id, m.status, m.pickup_address, m.destination_address, m.price, 
             m.is_paid, m.created_at, m.completed_at, m.actions,
             m.pickup_lat, m.pickup_lng, m.destination_lat, m.destination_lng,
             c.prenom as client_first_name, c.nom as client_last_name,
             c.telephone as client_phone_number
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
});

// Accept mission (only the assigned driver can accept it)
router.patch('/missions/:missionId/accept', requireDriverAuth, async (req: Request, res: Response) => {
  try {
    const missionId = String(req.params.missionId);
    const driverId = getDriverIdentity(req)!.id;

    // Check if mission exists, is pending, and is assigned to this driver
    const missionResult = await pool.query(
      'SELECT id, client_id, status FROM missions WHERE id = $1 AND status = $2 AND driver_id = $3',
      [missionId, 'pending', driverId]
    );
    
    if (missionResult.rows.length === 0) {
      return res.status(404).json({ error: 'Mission not found or not pending' });
    }
    
    // Update mission status
    await pool.query(
      'UPDATE missions SET status = $1, updated_at = now() WHERE id = $2',
      ['accepted', missionId]
    );
    
    // Update driver availability
    await pool.query(
      'UPDATE drivers SET is_available = false, updated_at = now() WHERE id = $1',
      [driverId]
    );
    
    // Send notification to client
    const clientResult = await pool.query(
      'SELECT id, device_token FROM clients WHERE id = (SELECT client_id FROM missions WHERE id = $1)',
      [missionId]
    );
    
    if (clientResult.rows.length > 0 && clientResult.rows[0].device_token) {
      await sendNotification(
        clientResult.rows[0].device_token,
        'Mission Acceptée',
        'Votre chauffeur a accepté votre mission'
      );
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
    });
    
    res.json({
      message: 'Mission accepted successfully'
    });
    
  } catch (error) {
    console.error('Accept mission error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;