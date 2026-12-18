import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import locationTrackingRouter from '../routes/location-tracking';
import { locationTrackingApiService } from '../services/locationTrackingApi';
import { buildTestApp } from '../testHelpers/supertestApp';
import { createToken } from '../utils/jwt';

// `update-location` exige un JWT chauffeur : le driverId du body n'est plus
// jamais accepté seul.
process.env.DRIVER_JWT_SECRET = 'location-rest-test-secret';

vi.mock('../middleware/requireAdminAuth', () => ({
  requireAdminAuth: (req: any, _res: any, next: any) => { req.admin = { id: 'admin-1', email: 'a@b.com', role: 'superadmin' }; next(); },
  signAdminToken: vi.fn(),
}));

vi.mock('../services/locationTrackingApi', () => ({
  locationTrackingApiService: {
    updateDriverLocation: vi.fn(),
    getDriverLocation: vi.fn(),
    getDriverLocationHistory: vi.fn(),
    updateDriverAvailability: vi.fn(),
    getDriverStatus: vi.fn(),
    getLocationTrackingStats: vi.fn(),
    cleanupOldLocationHistory: vi.fn(),
  },
}));

const app = buildTestApp('/api/location-tracking', locationTrackingRouter);
const service = vi.mocked(locationTrackingApiService);
const DRIVER_ID = 'driver-test';
const DRIVER_AUTH = `Bearer ${createToken({ id: DRIVER_ID, role: 'driver' })}`;

describe('Routes /api/location-tracking', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('POST /update-location', () => {
    it('met à jour la position et renvoie le message et la position', async () => {
      service.updateDriverLocation.mockResolvedValue({
        success: true,
        message: 'Location updated successfully',
        data: {
          driverId: DRIVER_ID,
          location: { latitude: 5.3277, longitude: -4.0331 },
          movementStatus: 'moving',
          warnings: [],
        },
      });

      const response = await request(app)
        .post('/api/location-tracking/update-location')
        .set('Authorization', DRIVER_AUTH)
        .send({ driverId: DRIVER_ID, latitude: 5.3277, longitude: -4.0331, speed: 30 })
        .expect(200);

      expect(response.body.message).toBe('Location updated successfully');
      expect(response.body.driverId).toBe(DRIVER_ID);
      expect(response.body.location.latitude).toBe(5.3277);
      expect(service.updateDriverLocation).toHaveBeenCalledWith(
        DRIVER_ID,
        expect.objectContaining({ latitude: 5.3277, longitude: -4.0331 }),
      );
    });

    it('rejette une requête sans coordonnées', async () => {
      await request(app)
        .post('/api/location-tracking/update-location')
        .set('Authorization', DRIVER_AUTH)
        .send({ driverId: DRIVER_ID })
        .expect(400);

      expect(service.updateDriverLocation).not.toHaveBeenCalled();
    });

    it('rejette une latitude invalide', async () => {
      await request(app)
        .post('/api/location-tracking/update-location')
        .set('Authorization', DRIVER_AUTH)
        .send({ driverId: DRIVER_ID, latitude: 'abc', longitude: -4.0331 })
        .expect(400);
    });

    it('rejette une longitude invalide', async () => {
      await request(app)
        .post('/api/location-tracking/update-location')
        .set('Authorization', DRIVER_AUTH)
        .send({ driverId: DRIVER_ID, latitude: 5.3277, longitude: 'abc' })
        .expect(400);
    });
  });

  describe('GET /driver-location', () => {
    it('renvoie la position courante', async () => {
      const location = { latitude: 5.3277, longitude: -4.0331, timestamp: new Date().toISOString() };
      service.getDriverLocation.mockResolvedValue({
        success: true,
        message: 'Driver location retrieved successfully',
        data: { driverId: DRIVER_ID, location, isRecent: true, locationAge: 0 },
      });

      const response = await request(app)
        .get('/api/location-tracking/driver-location')
        .set('Authorization', DRIVER_AUTH)
        .query({ driverId: DRIVER_ID })
        .expect(200);

      expect(response.body.driverId).toBe(DRIVER_ID);
      expect(response.body.location.latitude).toBe(5.3277);
    });

    it('renvoie 404 quand aucune position n’est connue', async () => {
      service.getDriverLocation.mockResolvedValue({
        success: false,
        message: 'Driver not found',
      });

      const response = await request(app)
        .get('/api/location-tracking/driver-location')
        .set('Authorization', DRIVER_AUTH)
        .query({ driverId: DRIVER_ID })
        .expect(404);

      expect(response.body.error).toBe('Driver not found');
    });

    it('refuse la position d’un autre chauffeur', async () => {
      await request(app)
        .get('/api/location-tracking/driver-location')
        .set('Authorization', DRIVER_AUTH)
        .query({ driverId: 'autre-chauffeur' })
        .expect(403);

      expect(service.getDriverLocation).not.toHaveBeenCalled();
    });

    it('exige driverId', async () => {
      await request(app)
        .get('/api/location-tracking/driver-location')
        .set('Authorization', DRIVER_AUTH)
        .expect(400);
    });
  });

  describe('GET /driver-location-history', () => {
    it('renvoie l’historique et le total pour la pagination', async () => {
      service.getDriverLocationHistory.mockResolvedValue({
        success: true,
        message: 'ok',
        data: {
          driverId: DRIVER_ID,
          history: [{ location: { latitude: 5.3, longitude: -4 }, timestamp: new Date().toISOString() }],
          pagination: { limit: 3, offset: 0, total: 5 },
        },
      });

      const response = await request(app)
        .get('/api/location-tracking/driver-location-history')
        .set('Authorization', DRIVER_AUTH)
        .query({ driverId: DRIVER_ID, limit: 3 })
        .expect(200);

      expect(response.body.total).toBe(5);
      expect(response.body.history).toHaveLength(1);
      expect(service.getDriverLocationHistory).toHaveBeenCalledWith(
        DRIVER_ID,
        expect.objectContaining({ limit: 3 }),
      );
    });

    it('rejette une limite hors bornes', async () => {
      await request(app)
        .get('/api/location-tracking/driver-location-history')
        .set('Authorization', DRIVER_AUTH)
        .query({ driverId: DRIVER_ID, limit: 0 })
        .expect(400);
    });

    it('rejette un offset négatif', async () => {
      await request(app)
        .get('/api/location-tracking/driver-location-history')
        .set('Authorization', DRIVER_AUTH)
        .query({ driverId: DRIVER_ID, offset: -1 })
        .expect(400);
    });
  });

  describe('PATCH /availability', () => {
    it('met à jour la disponibilité', async () => {
      service.updateDriverAvailability.mockResolvedValue({
        success: true,
        message: 'Driver availability updated to true',
        data: { driverId: DRIVER_ID, isAvailable: true },
      });

      const response = await request(app)
        .patch('/api/location-tracking/availability')
        .set('Authorization', DRIVER_AUTH)
        .send({ driverId: DRIVER_ID, isAvailable: true })
        .expect(200);

      expect(response.body.message).toBe('Driver availability updated to true');
      expect(response.body.isAvailable).toBe(true);
    });

    it('rejette un statut invalide', async () => {
      await request(app)
        .patch('/api/location-tracking/availability')
        .set('Authorization', DRIVER_AUTH)
        .send({ driverId: DRIVER_ID, isAvailable: 'oui' })
        .expect(400);
    });
  });

  describe('GET /driver-status', () => {
    it('renvoie le statut complet', async () => {
      service.getDriverStatus.mockResolvedValue({
        success: true,
        message: 'ok',
        data: {
          driverId: DRIVER_ID,
          status: { isAvailable: true, isOnline: true, lastLocation: null, activeMissions: 0 },
        },
      });

      const response = await request(app)
        .get('/api/location-tracking/driver-status')
        .set('Authorization', DRIVER_AUTH)
        .query({ driverId: DRIVER_ID })
        .expect(200);

      expect(response.body.status.isOnline).toBe(true);
    });

    it('renvoie 404 quand le chauffeur n’existe pas', async () => {
      service.getDriverStatus.mockResolvedValue({ success: false, message: 'Driver not found' });

      await request(app)
        .get('/api/location-tracking/driver-status')
        .set('Authorization', DRIVER_AUTH)
        .query({ driverId: DRIVER_ID })
        .expect(404);
    });

    it('refuse le statut d’un autre chauffeur', async () => {
      await request(app)
        .get('/api/location-tracking/driver-status')
        .set('Authorization', DRIVER_AUTH)
        .query({ driverId: 'autre-chauffeur' })
        .expect(403);
    });
  });

  describe('GET /stats et DELETE /cleanup', () => {
    it('renvoie les statistiques', async () => {
      service.getLocationTrackingStats.mockResolvedValue({
        success: true,
        message: 'ok',
        data: { totalDrivers: 3, onlineDrivers: 1, activeDrivers: 2, totalLocationUpdates: 10 },
      });

      const response = await request(app).get('/api/location-tracking/stats').expect(200);
      expect(response.body.totalDrivers).toBe(3);
    });

    it('nettoie l’historique', async () => {
      service.cleanupOldLocationHistory.mockResolvedValue({
        success: true,
        message: 'ok',
        data: { deletedRecords: 4 },
      });

      const response = await request(app).delete('/api/location-tracking/cleanup').expect(200);
      expect(response.body.deletedRecords).toBe(4);
    });
  });
});
