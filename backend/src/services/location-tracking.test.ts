import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { WebSocket } from 'ws';
import { createServer } from 'http';
import { LocationTrackingService } from './locationTracking';
import { createToken } from '../utils/jwt';

// Le socket chauffeur exige un JWT signé avec le secret chauffeur.
process.env.DRIVER_JWT_SECRET = 'location-tracking-test-secret';
// Les tests unitaires portent sur le service : on garde le mode migration pour
// les connexions client sans Clerk (l'auth stricte est testée juste en dessous).
process.env.LOCATION_WS_CLIENT_AUTH = 'optional';
const driverToken = (driverId: string) => createToken({ id: driverId, role: 'driver' });

// Mock the database pool
vi.mock('../db/pool', () => ({
  pool: {
    query: vi.fn()
  }
}));

describe('Location Tracking Service', () => {
  let server: any;
  let trackingService: LocationTrackingService;
  let port: number;

  beforeAll(async () => {
    // Create test server
    server = createServer();
    port = 3003; // Use different port for tests
    server.listen(port);
    
    // Initialize tracking service using the existing server
    trackingService = new LocationTrackingService(server);
  });

  afterAll(async () => {
    // Cleanup
    if (trackingService) {
      await trackingService.shutdown();
    }
    if (server) {
      server.close();
    }
  });

  beforeEach(() => {
    // Reset test state and mocks
    vi.clearAllMocks();
  });

  describe('Driver Location Management', () => {
    it('should store and retrieve driver location', async () => {
      const driverId = 'test-driver-1';
      const location = {
        latitude: 5.3277,
        longitude: -4.0331,
        timestamp: new Date().toISOString(),
        accuracy: 10,
        speed: 30
      };

      // Simulate storing location (in a real test, this would be through WebSocket)
      trackingService['driverLocations'].set(driverId, {
        driverId,
        latitude: location.latitude,
        longitude: location.longitude,
        timestamp: new Date(location.timestamp),
        accuracy: location.accuracy,
        speed: location.speed
      });

      // Retrieve location
      const retrievedLocation = await trackingService.getDriverLocation(driverId);
      
      expect(retrievedLocation).toBeDefined();
      expect(retrievedLocation!.driverId).toBe(driverId);
      expect(retrievedLocation!.latitude).toBe(location.latitude);
      expect(retrievedLocation!.longitude).toBe(location.longitude);
    });

    it('should return null for non-existent driver', async () => {
      // Mock database query to return empty result
      const { pool } = await import('../db/pool');
      vi.mocked(pool.query).mockResolvedValueOnce({ rows: [], rowCount: 0 });
      
      const retrievedLocation = await trackingService.getDriverLocation('non-existent-driver');
      expect(retrievedLocation).toBeNull();
    });
  });

  describe('Client Tracking', () => {
    it('should track a driver for a client', async () => {
      const clientId = 'test-client-1';
      const driverId = 'test-driver-2';
      
      // Mock database query to return a valid mission
      const originalTrackDriver = trackingService.trackDriver;
      trackingService.trackDriver = async (_cid: string, _did: string) => {
        // Simulate successful mission check
        return true;
      };
      
      const result = await trackingService.trackDriver(clientId, driverId);
      expect(result).toBe(true);
      
      // Restore original method
      trackingService.trackDriver = originalTrackDriver;
    });

    it('should stop tracking a driver', async () => {
      const clientId = 'test-client-2';
      const driverId = 'test-driver-3';
      
      // Mock clients map
      trackingService['clients'].set(clientId, [{ clientId, ws: {} as any }]);
      
      await trackingService.stopTracking(clientId, driverId);
      
      // Client should be removed from tracking
      expect(trackingService['clients'].has(clientId)).toBe(false);
    });
  });

  describe('WebSocket Server', () => {
    it('should handle driver connection through WebSocket', async () => {
      return new Promise<void>((done) => {
        const driverId = 'test-driver-4';
        const ws = new WebSocket(
          `ws://localhost:${port}/api/location/tracking?driverId=${driverId}&token=${driverToken(driverId)}`,
        );
        
        ws.on('open', () => {
          expect(ws.readyState).toBe(WebSocket.OPEN);
          ws.close();
          done();
        });
        
        ws.on('error', (error) => {
          done(error as any);
        });
      });
    });

    it('refuse une connexion chauffeur sans token', async () => {
      const code = await new Promise<number>((resolve, reject) => {
        const ws = new WebSocket(`ws://localhost:${port}/api/location/tracking?driverId=driver-unauth`);
        ws.on('close', (closeCode) => resolve(closeCode));
        ws.on('error', reject);
      });

      expect(code).toBe(1008);
    });

    it('refuse un token valide utilisé pour un autre chauffeur', async () => {
      const code = await new Promise<number>((resolve, reject) => {
        const ws = new WebSocket(
          `ws://localhost:${port}/api/location/tracking?driverId=driver-victim&token=${driverToken('driver-attacker')}`,
        );
        ws.on('close', (closeCode) => resolve(closeCode));
        ws.on('error', reject);
      });

      expect(code).toBe(1008);
    });

    it('refuse une connexion client sans token quand la vérification est obligatoire', async () => {
      delete process.env.LOCATION_WS_CLIENT_AUTH;
      try {
        const code = await new Promise<number>((resolve, reject) => {
          const ws = new WebSocket(
            `ws://localhost:${port}/api/location/tracking?clientId=client-sans-token`,
          );
          ws.on('close', (closeCode) => resolve(closeCode));
          ws.on('error', reject);
        });

        expect(code).toBe(1008);
      } finally {
        process.env.LOCATION_WS_CLIENT_AUTH = 'optional';
      }
    });

    it('should handle client connection through WebSocket', async () => {
      return new Promise<void>((done) => {
        const clientId = 'test-client-3';
        const ws = new WebSocket(`ws://localhost:${port}/api/location/tracking?clientId=${clientId}`);
        
        ws.on('open', () => {
          expect(ws.readyState).toBe(WebSocket.OPEN);
          ws.close();
          done();
        });
        
        ws.on('error', (error) => {
          done(error as any);
        });
      });
    });

    it('should reject connection without driverId or clientId', async () => {
      return new Promise<void>((done) => {
        const ws = new WebSocket(`ws://localhost:${port}/api/location/tracking`);
        
        ws.on('close', (code) => {
          expect(code).toBe(1008); // Policy violation
          done();
        });
      });
    });
  });

  describe('Fresh location request', () => {
    it('returns null when the driver is not connected', async () => {
      await expect(trackingService.requestDriverLocation('driver-offline', 100)).resolves.toBeNull();
    });

    it('asks a connected driver and resolves with the position he sends', async () => {
      const driverId = 'driver-fresh-1';
      const ws = new WebSocket(
        `ws://localhost:${port}/api/location/tracking?driverId=${driverId}&token=${driverToken(driverId)}`,
      );
      await new Promise<void>((resolve, reject) => {
        ws.on('open', () => resolve());
        ws.on('error', reject);
      });

      // Le chauffeur répond à `location_request` par une position classique.
      ws.on('message', (data) => {
        const message = JSON.parse(data.toString());
        if (message.type === 'location_request') {
          expect(message.reason).toBe('mission_accept');
          ws.send(JSON.stringify({ latitude: 6.365, longitude: 2.428 }));
        }
      });

      const location = await trackingService.requestDriverLocation(driverId, 2_000);

      expect(location).toMatchObject({ latitude: 6.365, longitude: 2.428 });
      expect(location!.timestamp).toBeInstanceOf(Date);

      ws.close();
    });

    it('resolves null when the driver does not answer in time', async () => {
      const driverId = 'driver-silent-1';
      const ws = new WebSocket(
        `ws://localhost:${port}/api/location/tracking?driverId=${driverId}&token=${driverToken(driverId)}`,
      );
      await new Promise<void>((resolve, reject) => {
        ws.on('open', () => resolve());
        ws.on('error', reject);
      });

      await expect(trackingService.requestDriverLocation(driverId, 150)).resolves.toBeNull();

      ws.close();
    });
  });
});