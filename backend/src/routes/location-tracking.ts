import { Router, Request, Response } from 'express';
import { body, query } from 'express-validator';
import { validateRequest } from '../utils/validateRequest';
import { pool } from '../db/pool';
import { locationTrackingApiService } from '../services/locationTrackingApi';
import { getDriverIdentity, requireDriverAuth, requireDriverOrClerkAuth } from '../middleware/driverAuth';

const router = Router();

const ACTIVE_MISSION_STATUSES = "'accepted', 'in_progress'";

/**
 * Lecture d'une position : un chauffeur ne voit que la sienne, un client
 * (Clerk) uniquement celle d'un chauffeur avec lequel il a une mission active.
 * Répond et retourne `false` si l'accès est refusé.
 */
async function canReadDriverLocation(
  req: Request,
  res: Response,
  driverId: string,
): Promise<boolean> {
  const identity = getDriverIdentity(req);
  if (identity?.role === 'driver') {
    if (String(identity.id) === String(driverId)) return true;
    res.status(403).json({ error: 'Forbidden' });
    return false;
  }

  const clerkUserId = req.auth?.userId;
  if (!clerkUserId) {
    res.status(401).json({ error: 'Authentication required' });
    return false;
  }

  const mission = await pool.query(
    `SELECT m.id FROM missions m JOIN clients c ON c.id = m.client_id
     WHERE m.driver_id = $1 AND c.clerk_user_id = $2
       AND m.status IN (${ACTIVE_MISSION_STATUSES})
     ORDER BY m.created_at DESC
     LIMIT 1`,
    [driverId, clerkUserId],
  );

  if (mission.rows.length > 0) return true;

  res.status(403).json({ error: 'Forbidden' });
  return false;
}

// Update driver location (authenticated driver; driverId accepted for backward compat)
router.post('/update-location',
  requireDriverAuth,
  [
    body('driverId').optional().isString(),
    body('latitude').isFloat().withMessage('Valid latitude is required'),
    body('longitude').isFloat().withMessage('Valid longitude is required'),
    body('accuracy').optional().isFloat().withMessage('Valid accuracy is required'),
    body('speed').optional().isFloat().withMessage('Valid speed is required'),
    validateRequest
  ],
  async (req: Request, res: Response) => {
    try {
      const authDriverId = getDriverIdentity(req)?.id;
      const driverId = authDriverId || req.body.driverId;
      if (!driverId) {
        return res.status(401).json({ error: 'Driver authentication required' });
      }

      const { latitude, longitude, accuracy, speed } = req.body;
      
      const result = await locationTrackingApiService.updateDriverLocation(driverId, {
        latitude,
        longitude,
        accuracy,
        speed
      });
      
      if (result.success) {
        res.json({ message: result.message, ...result.data });
      } else {
        res.status(400).json({ error: result.message });
      }
      
    } catch (error) {
      console.error('Update location error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }
);

// Get driver location (chauffeur lui-même, ou client avec mission active)
router.get('/driver-location',
  requireDriverOrClerkAuth,
  [
    query('driverId').notEmpty().withMessage('Driver ID is required'),
    validateRequest
  ],
  async (req: Request, res: Response) => {
    try {
      const { driverId } = req.query;

      if (!(await canReadDriverLocation(req, res, driverId as string))) return;

      const result = await locationTrackingApiService.getDriverLocation(driverId as string);
      
      if (result.success) {
        res.json(result.data);
      } else {
        res.status(404).json({ error: result.message });
      }
      
    } catch (error) {
      console.error('Get driver location error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }
);

// Get driver location history (mêmes règles d'accès que la position courante)
router.get('/driver-location-history',
  requireDriverOrClerkAuth,
  [
    query('driverId').notEmpty().withMessage('Driver ID is required'),
    query('limit').optional().isInt({ min: 1, max: 1000 }).withMessage('Limit must be between 1 and 1000'),
    query('offset').optional().isInt({ min: 0 }).withMessage('Offset must be a positive number'),
    validateRequest
  ],
  async (req: Request, res: Response) => {
    try {
      const { driverId, limit, offset } = req.query;

      if (!(await canReadDriverLocation(req, res, driverId as string))) return;

      const result = await locationTrackingApiService.getDriverLocationHistory(
        driverId as string,
        {
          limit: limit ? parseInt(limit as string) : undefined,
          offset: offset ? parseInt(offset as string) : undefined
        }
      );
      
      if (result.success) {
        res.json({ ...result.data, total: result.data.pagination.total });
      } else {
        res.status(500).json({ error: result.message });
      }
      
    } catch (error) {
      console.error('Get driver location history error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }
);

// Update driver availability (own status only: identité issue du JWT)
router.patch('/availability',
  requireDriverAuth,
  [
    body('isAvailable').isBoolean().withMessage('Availability status is required'),
    validateRequest
  ],
  async (req: Request, res: Response) => {
    try {
      const driverId = getDriverIdentity(req)!.id;
      const { isAvailable } = req.body;
      
      const result = await locationTrackingApiService.updateDriverAvailability(driverId, isAvailable);
      
      if (result.success) {
        res.json({ message: result.message, ...result.data });
      } else {
        res.status(500).json({ error: result.message });
      }
      
    } catch (error) {
      console.error('Update driver availability error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }
);

// Get driver status (mêmes règles d'accès : il contient la dernière position)
router.get('/driver-status',
  requireDriverOrClerkAuth,
  [
    query('driverId').notEmpty().withMessage('Driver ID is required'),
    validateRequest
  ],
  async (req: Request, res: Response) => {
    try {
      const { driverId } = req.query;

      if (!(await canReadDriverLocation(req, res, driverId as string))) return;

      const result = await locationTrackingApiService.getDriverStatus(driverId as string);
      
      if (result.success) {
        res.json(result.data);
      } else {
        res.status(404).json({ error: result.message });
      }
      
    } catch (error) {
      console.error('Get driver status error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }
);

// Get location tracking statistics
router.get('/stats', async (req: Request, res: Response) => {
  try {
    const result = await locationTrackingApiService.getLocationTrackingStats();
    
    if (result.success) {
      res.json(result.data);
    } else {
      res.status(500).json({ error: result.message });
    }
    
  } catch (error) {
    console.error('Get location tracking stats error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Clean up old location history (admin endpoint)
router.delete('/cleanup', async (req: Request, res: Response) => {
  try {
    const result = await locationTrackingApiService.cleanupOldLocationHistory();
    
    if (result.success) {
      res.json(result.data);
    } else {
      res.status(500).json({ error: result.message });
    }
    
  } catch (error) {
    console.error('Cleanup location history error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;