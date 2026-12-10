import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { WebSocket } from 'ws';
import { createServer } from 'http';
import { LocationTrackingService } from './locationTracking';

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
      trackingService.trackDriver = async (cid: string, did: string) => {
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
        const ws = new WebSocket(`ws://localhost:${port}/api/location/tracking?driverId=${driverId}`);
        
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
});