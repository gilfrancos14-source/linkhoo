import { Router, Request, Response } from 'express';
import { body, query } from 'express-validator';
import { validateRequest } from '../utils/validateRequest';
import { pool } from '../db/pool';
import { locationTrackingApiService } from '../services/locationTrackingApi';
import { getDriverIdentity, requireDriverAuth, requireDriverOrClerkAuth } from '../middleware/driverAuth';
import { requireAdminAuth } from '../middleware/requireAdminAuth';

const router = Router();
export const adminRouter = Router();
export const chauffeurRouter = Router();

const ACTIVE_MISSION_STATUSES = "'accepted', 'in_progress'";

async function canReadDriverLocation(req: Request, res: Response, driverId: string): Promise<boolean> {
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

function resolveDriverId(req: Request): string | null {
  // IdentitAc issue du jeton/acteur uniquement (jamais du body).
  return getDriverIdentity(req)?.id || (req.actor?.type === 'chauffeur' ? req.actor.id : null);
}

const updateLocationHandler = async (req: Request, res: Response) => {
  try {
    const driverId = resolveDriverId(req);
    if (!driverId) return res.status(401).json({ error: 'Driver authentication required' });
    const { latitude, longitude, accuracy, speed } = req.body;
    const result = await locationTrackingApiService.updateDriverLocation(driverId, { latitude, longitude, accuracy, speed });
    if (result.success) return res.json({ message: result.message, ...result.data });
    return res.status(400).json({ error: result.message });
  } catch (error) {
    console.error('Update location error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
};

const getLocationHandler = async (req: Request, res: Response) => {
  try {
    const driverId = String(req.query.driverId || (req.actor?.type === 'chauffeur' ? req.actor.id : ''));
    if (!driverId) return res.status(400).json({ error: 'Driver ID is required' });
    if (!(await canReadDriverLocation(req, res, driverId))) return;
    const result = await locationTrackingApiService.getDriverLocation(driverId);
    if (result.success) return res.json(result.data);
    return res.status(404).json({ error: result.message });
  } catch (error) {
    console.error('Get driver location error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
};

const getLocationHistoryHandler = async (req: Request, res: Response) => {
  try {
    const driverId = String(req.query.driverId || (req.actor?.type === 'chauffeur' ? req.actor.id : ''));
    if (!driverId) return res.status(400).json({ error: 'Driver ID is required' });
    if (!(await canReadDriverLocation(req, res, driverId))) return;
    const { limit, offset } = req.query;
    const result = await locationTrackingApiService.getDriverLocationHistory(driverId, {
      limit: limit ? parseInt(limit as string) : undefined,
      offset: offset ? parseInt(offset as string) : undefined,
    });
    if (result.success) return res.json({ ...result.data, total: result.data.pagination.total });
    return res.status(500).json({ error: result.message });
  } catch (error) {
    console.error('Get driver location history error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
};

const patchAvailabilityHandler = async (req: Request, res: Response) => {
  try {
    const driverId = getDriverIdentity(req)?.id || (req.actor?.type === 'chauffeur' ? req.actor.id : null);
    if (!driverId) return res.status(401).json({ error: 'Driver authentication required' });
    const { isAvailable } = req.body;
    const result = await locationTrackingApiService.updateDriverAvailability(driverId, isAvailable);
    if (result.success) return res.json({ message: result.message, ...result.data });
    return res.status(500).json({ error: result.message });
  } catch (error) {
    console.error('Update driver availability error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
};

const getStatusHandler = async (req: Request, res: Response) => {
  try {
    const driverId = String(req.query.driverId || (req.actor?.type === 'chauffeur' ? req.actor.id : ''));
    if (!driverId) return res.status(400).json({ error: 'Driver ID is required' });
    if (!(await canReadDriverLocation(req, res, driverId))) return;
    const result = await locationTrackingApiService.getDriverStatus(driverId);
    if (result.success) return res.json(result.data);
    return res.status(404).json({ error: result.message });
  } catch (error) {
    console.error('Get driver status error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
};

const updateLocationValidators = [
  body('driverId').optional().isString(),
  body('latitude').isFloat().withMessage('Valid latitude is required'),
  body('longitude').isFloat().withMessage('Valid longitude is required'),
  body('accuracy').optional().isFloat().withMessage('Valid accuracy is required'),
  body('speed').optional().isFloat().withMessage('Valid speed is required'),
  validateRequest,
];
const driverIdQueryValidators = [query('driverId').notEmpty().withMessage('Driver ID is required'), validateRequest];
const historyValidators = [
  query('driverId').notEmpty().withMessage('Driver ID is required'),
  query('limit').optional().isInt({ min: 1, max: 1000 }).withMessage('Limit must be between 1 and 1000'),
  query('offset').optional().isInt({ min: 0 }).withMessage('Offset must be a positive number'),
  validateRequest,
];
const availabilityValidators = [body('isAvailable').isBoolean().withMessage('Availability status is required'), validateRequest];

// Legacy routes (mixed auth) - kept for backward compat
router.post('/update-location', requireDriverAuth, updateLocationValidators, updateLocationHandler);
router.get('/driver-location', requireDriverOrClerkAuth, driverIdQueryValidators, getLocationHandler);
router.get('/driver-location-history', requireDriverOrClerkAuth, historyValidators, getLocationHistoryHandler);
router.patch('/availability', requireDriverAuth, availabilityValidators, patchAvailabilityHandler);
router.get('/driver-status', requireDriverOrClerkAuth, driverIdQueryValidators, getStatusHandler);

// Canonical chauffeur surface (/api/chauffeur/location)
chauffeurRouter.post('/', updateLocationValidators, updateLocationHandler);
chauffeurRouter.get('/', async (req: Request, res: Response) => {
  if (!req.query.driverId && req.actor?.type === 'chauffeur') (req.query as any).driverId = req.actor.id;
  return getLocationHandler(req, res);
});
chauffeurRouter.get('/history', async (req: Request, res: Response) => {
  if (!req.query.driverId && req.actor?.type === 'chauffeur') (req.query as any).driverId = req.actor.id;
  return getLocationHistoryHandler(req, res);
});
chauffeurRouter.patch('/availability', availabilityValidators, patchAvailabilityHandler);
chauffeurRouter.get('/status', async (req: Request, res: Response) => {
  if (!req.query.driverId && req.actor?.type === 'chauffeur') (req.query as any).driverId = req.actor.id;
  return getStatusHandler(req, res);
});

// Admin
const getLocationStats = async (_req: Request, res: Response) => {
  try {
    const result = await locationTrackingApiService.getLocationTrackingStats();
    if (result.success) return res.json(result.data);
    return res.status(500).json({ error: result.message });
  } catch (error) {
    console.error('Get location tracking stats error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
};
router.get('/stats', requireAdminAuth, getLocationStats);
adminRouter.get('/stats', getLocationStats);

const cleanupLocationHistory = async (_req: Request, res: Response) => {
  try {
    const result = await locationTrackingApiService.cleanupOldLocationHistory();
    if (result.success) return res.json(result.data);
    return res.status(500).json({ error: result.message });
  } catch (error) {
    console.error('Cleanup location history error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
};
router.delete('/cleanup', requireAdminAuth, cleanupLocationHistory);
adminRouter.delete('/cleanup', cleanupLocationHistory);

export default router;
