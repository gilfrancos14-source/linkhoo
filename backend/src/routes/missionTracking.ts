import { Router, Request, Response, NextFunction } from 'express';
import { body, param } from 'express-validator';
import { validateRequest } from '../utils/validateRequest';
import { pool } from '../db/pool';
import { getMissionTracking, ingestMissionDriverLocation } from '../services/missionTrackingService';
import { locationTrackingApiService } from '../services/locationTrackingApi';
import { requireDriverAuth, requireDriverOrClerkAuth, getDriverIdentity } from '../middleware/driverAuth';

const router = Router();
/** Surface client (`/api/client/tracking`) : suivi d'une mission du client. */
export const clientRouter = Router();

async function canReadMission(missionId: string, req: Request): Promise<boolean> {
  const driver = getDriverIdentity(req);
  if (driver?.role === 'driver') {
    const r = await pool.query('SELECT 1 FROM missions WHERE id=$1 AND driver_id=$2 LIMIT 1', [missionId, driver.id]);
    return r.rows.length > 0;
  }
  const clerkId = req.auth?.userId;
  if (clerkId) {
    const r = await pool.query(
      `SELECT 1 FROM missions m JOIN clients c ON c.id = m.client_id
       WHERE m.id = $1 AND c.clerk_user_id = $2 LIMIT 1`,
      [missionId, clerkId]
    );
    return r.rows.length > 0;
  }
  return false;
}

// GET /api/mission-tracking/:missionId - client (Clerk) ou chauffeur (JWT)
router.get('/:missionId', requireDriverOrClerkAuth,
  [param('missionId').notEmpty(), validateRequest],
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const missionId = String(req.params.missionId);
      if (!(await canReadMission(missionId, req))) return res.status(403).json({ error: 'Forbidden' });
      return res.json(await getMissionTracking(missionId));
    } catch (error: any) {
      if (error?.message === 'Mission not found') return res.status(404).json({ error: 'Mission not found' });
      next(error);
    }
  }
);

// GET /api/client/tracking/:missionId — client uniquement (la surface garde
// déjà l'acteur ; l'appartenance de la mission est vérifiée ici).
const getClientMissionTracking = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const missionId = String(req.params.missionId);
    const clerkUserId = req.actor?.clerkUserId ?? req.auth?.userId;
    if (!clerkUserId) return res.status(401).json({ error: 'Non autorisé' });
    const result = await pool.query(
      `SELECT 1 FROM missions m JOIN clients c ON c.id = m.client_id
       WHERE m.id = $1 AND c.clerk_user_id = $2 LIMIT 1`,
      [missionId, clerkUserId],
    );
    if (result.rows.length === 0) return res.status(403).json({ error: 'Forbidden' });
    return res.json(await getMissionTracking(missionId));
  } catch (error: any) {
    if (error?.message === 'Mission not found') return res.status(404).json({ error: 'Mission not found' });
    next(error);
  }
};

clientRouter.get(
  '/:missionId',
  [param('missionId').notEmpty(), validateRequest],
  getClientMissionTracking,
);

// POST /api/mission-tracking/:missionId/location - chauffeur assigné uniquement
router.post('/:missionId/location', requireDriverAuth,
  [
    param('missionId').notEmpty(),
    body('lat').isFloat({ min: -90, max: 90 }).withMessage('lat required'),
    body('lng').isFloat({ min: -180, max: 180 }).withMessage('lng required'),
    body('accuracy').optional().isFloat({ min: 0 }),
    body('speed').optional().isFloat({ min: 0 }),
    body('heading').optional().isFloat({ min: 0, max: 360 }),
    body('timestamp').optional().isISO8601(),
    validateRequest
  ],
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const missionId = String(req.params.missionId);
      const driverId = getDriverIdentity(req)!.id;

      const mission = await pool.query('SELECT id, driver_id, status FROM missions WHERE id=$1', [missionId]);
      if (mission.rows.length === 0) return res.status(404).json({ error: 'Mission not found' });
      if (String(mission.rows[0].driver_id) !== String(driverId)) return res.status(403).json({ error: 'Forbidden' });

      const payload = {
        lat: Number(req.body.lat),
        lng: Number(req.body.lng),
        accuracy: req.body.accuracy != null ? Number(req.body.accuracy) : undefined,
        speed: req.body.speed != null ? Number(req.body.speed) : undefined,
        heading: req.body.heading != null ? Number(req.body.heading) : undefined,
        timestamp: req.body.timestamp,
      };

      try {
        await locationTrackingApiService.updateDriverLocation(driverId, {
          latitude: payload.lat,
          longitude: payload.lng,
          accuracy: payload.accuracy,
          speed: payload.speed,
        }, { skipMissionIngest: true });
      } catch (e) {
        console.warn('[mission-tracking] legacy location update failed:', (e as Error).message);
      }

      const snapshot = await ingestMissionDriverLocation({ missionId, driverId, location: payload });

      try {
        const { getTrackingService } = await import('../services/locationTracking');
        getTrackingService().broadcastTrackingUpdate(driverId, {
          driverId,
          latitude: payload.lat,
          longitude: payload.lng,
          timestamp: snapshot.driverLocation?.capturedAt ?? new Date(),
          accuracy: payload.accuracy,
          speed: payload.speed,
          missionId,
          etaSeconds: snapshot.eta.seconds ?? undefined,
          remainingDistanceMeters: snapshot.eta.remainingDistanceMeters ?? undefined,
        } as any);
      } catch {
        // WS non initialisé : le tracking REST reste disponible.
      }

      return res.json({ ok: true, tracking: snapshot });
    } catch (error: any) {
      if (error?.message === 'Mission not found') return res.status(404).json({ error: 'Mission not found' });
      if (error?.message === 'Implausible speed' || error?.message === 'Invalid coordinates' || error?.message === 'Coordinates out of range') {
        return res.status(400).json({ error: error.message });
      }
      next(error);
    }
  }
);

export const chauffeurRouter = router;
export default router;
