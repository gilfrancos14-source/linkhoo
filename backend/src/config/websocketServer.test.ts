import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { WebSocket } from 'ws';
import { createServer } from 'http';
import { initializeWebSocketManager, getWebSocketManager } from './websocketServer';

describe('WebSocket Server', () => {
  let server: any;
  let wsManager: any;
  let port: number;

  beforeAll(async () => {
    // Create test server
    server = createServer();
    port = 3002; // Use different port for tests
    server.listen(port);
    
    // Initialize WebSocket server
    wsManager = initializeWebSocketManager(server);
  });

  afterAll(async () => {
    // Cleanup
    if (wsManager) {
      wsManager.shutdown();
    }
    if (server) {
      server.close();
    }
  });

  beforeEach(() => {
    // Reset test state
  });

  describe('WebSocket Connection', () => {
    it('should allow driver connection', async () => {
      return new Promise<void>((done) => {
        const driverId = 'test-driver-1';
        const ws = new WebSocket(`ws://localhost:${port}/api/ws?driverId=${driverId}`);
        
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

    it('should allow client connection', async () => {
      return new Promise<void>((done) => {
        const clientId = 'test-client-1';
        const ws = new WebSocket(`ws://localhost:${port}/api/ws?clientId=${clientId}`);
        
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
        const ws = new WebSocket(`ws://localhost:${port}/api/ws`);
        
        ws.on('close', (code) => {
          expect(code).toBe(1008); // Policy violation
          done();
        });
      });
    });
  });

  describe('Location Updates', () => {
    it('should handle location updates from driver', async () => {
      return new Promise<void>((done) => {
        const driverId = 'test-driver-2';
        const clientId = 'test-client-2';
        let clientReceivedMessage = false;
        
        // Connect client
        const clientWs = new WebSocket(`ws://localhost:${port}/api/ws?clientId=${clientId}`);
        
        clientWs.on('open', () => {
          // Connect driver
          const driverWs = new WebSocket(`ws://localhost:${port}/api/ws?driverId=${driverId}`);
          
          driverWs.on('open', () => {
            // Send location update
            const location = {
              latitude: 5.3277,
              longitude: -4.0331,
              timestamp: new Date().toISOString(),
              accuracy: 10,
              speed: 30
            };
            
            driverWs.send(JSON.stringify({
              type: 'location_update',
              location
            }));
            
            // Check if client receives the update
            clientWs.on('message', (data) => {
              const message = JSON.parse(data.toString());
              if (message.type === 'driver_location_update') {
                expect(message.driverId).toBe(driverId);
                expect(message.location.latitude).toBe(5.3277);
                expect(message.location.longitude).toBe(-4.0331);
                clientReceivedMessage = true;
                driverWs.close();
                clientWs.close();
                done();
              }
            });
          });
        });
        
        setTimeout(() => {
          if (!clientReceivedMessage) {
            done(new Error('Client did not receive location update') as any);
          }
        }, 5000);
      });
    });

    it('should validate location data format', async () => {
      return new Promise<void>((done) => {
        const driverId = 'test-driver-3';
        const ws = new WebSocket(`ws://localhost:${port}/api/ws?driverId=${driverId}`);
        
        ws.on('open', () => {
          // Send invalid location data
          ws.send(JSON.stringify({
            type: 'location_update',
            location: {
              latitude: 'invalid', // Should be number
              longitude: -4.0331
            }
          }));
          
          ws.on('message', (data) => {
            const message = JSON.parse(data.toString());
            expect(message.error).toBeDefined();
            expect(message.error).toContain('Invalid message format');
            ws.close();
            done();
          });
        });
        
        setTimeout(() => {
          done(new Error('Did not receive error message') as any);
        }, 3000);
      });
    });
  });

  describe('Mission Tracking', () => {
    it('should handle mission status updates', async () => {
      return new Promise<void>((done) => {
        const driverId = 'test-driver-4';
        const clientId = 'test-client-4';
        const missionId = 'test-mission-1';
        
        // Connect client
        const clientWs = new WebSocket(`ws://localhost:${port}/api/ws?clientId=${clientId}`);
        
        clientWs.on('open', () => {
          // Connect driver
          const driverWs = new WebSocket(`ws://localhost:${port}/api/ws?driverId=${driverId}`);
          
          driverWs.on('open', () => {
            // Send mission status update
            driverWs.send(JSON.stringify({
              type: 'mission_status_update',
              missionId,
              status: 'in_progress',
              clientId
            }));
            
            // Check if client receives the update
            clientWs.on('message', (data) => {
              const message = JSON.parse(data.toString());
              if (message.type === 'mission_status_update') {
                expect(message.driverId).toBe(driverId);
                expect(message.missionId).toBe(missionId);
                expect(message.status).toBe('in_progress');
                driverWs.close();
                clientWs.close();
                done();
              }
            });
          });
        });
        
        setTimeout(() => {
          done(new Error('Client did not receive mission status update') as any);
        }, 5000);
      });
    });
  });

  describe('Connection Management', () => {
    it('should handle disconnections gracefully', async () => {
      return new Promise<void>((done) => {
        const driverId = 'test-driver-5';
        let disconnectCount = 0;
        
        // Connect driver
        const ws = new WebSocket(`ws://localhost:${port}/api/ws?driverId=${driverId}`);
        
        ws.on('open', () => {
          // Simulate disconnection
          ws.terminate();
        });
        
        ws.on('close', () => {
          disconnectCount++;
          if (disconnectCount === 1) {
            // Reconnect
            const newWs = new WebSocket(`ws://localhost:${port}/api/ws?driverId=${driverId}`);
            
            newWs.on('open', () => {
              disconnectCount++;
              newWs.close();
              expect(disconnectCount).toBe(2);
              done();
            });
          }
        });
      });
    });
  });
});