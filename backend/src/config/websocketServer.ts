import { Server as HttpServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { EventEmitter } from 'events';
import { LocationTrackingService } from '../services/locationTracking';

interface ClientSubscription {
  clientId: string;
  ws: WebSocket;
}

interface DriverSubscription {
  driverId: string;
  ws: WebSocket;
}

export class WebSocketManager extends EventEmitter {
  private wss: WebSocketServer;
  private clients: Map<string, ClientSubscription[]> = new Map();
  private drivers: Map<string, DriverSubscription> = new Map();
  private trackingService: LocationTrackingService | null = null;

  constructor(server: HttpServer) {
    super();
    this.wss = new WebSocketServer({ 
      server,
      path: '/api/ws'
    });
    
    this.setupWebSocketServer();
  }

  private setupWebSocketServer() {
    this.wss.on('connection', (ws: WebSocket, req) => {
      try {
        const url = new URL(req.url!, `http://${req.headers.host}`);
        const driverId = url.searchParams.get('driverId');
        const clientId = url.searchParams.get('clientId');
        
        if (!driverId && !clientId) {
          ws.close(1008, 'Missing driverId or clientId parameter');
          return;
        }

        if (driverId) {
          this.addDriverConnection(driverId, ws);
        } else if (clientId) {
          this.addClientConnection(clientId, ws);
        }
      } catch (error) {
        console.error('Error handling WebSocket connection:', error);
        ws.close(1011, 'Internal server error');
      }
    });

    this.wss.on('error', (error) => {
      console.error('WebSocket server error:', error);
    });
  }

  private addDriverConnection(driverId: string, ws: WebSocket) {
    console.log(`Driver ${driverId} connected to WebSocket`);
    
    // Remove existing connection for this driver
    this.removeDriverConnection(driverId);
    
    this.drivers.set(driverId, { driverId, ws });
    
    ws.on('message', (data) => {
      try {
        const message = JSON.parse(data.toString());
        this.handleDriverMessage(driverId, message);
      } catch (error) {
        console.error('Error processing driver message:', error);
        ws.send(JSON.stringify({ error: 'Invalid message format' }));
      }
    });

    ws.on('close', () => {
      console.log(`Driver ${driverId} disconnected from WebSocket`);
      this.removeDriverConnection(driverId);
    });

    ws.on('error', (error) => {
      console.error(`Driver ${driverId} WebSocket error:`, error);
      this.removeDriverConnection(driverId);
    });
  }

  private addClientConnection(clientId: string, ws: WebSocket) {
    console.log(`Client ${clientId} connected to WebSocket`);
    
    if (!this.clients.has(clientId)) {
      this.clients.set(clientId, []);
    }
    
    this.clients.get(clientId)!.push({ clientId, ws });
    
    ws.on('message', (data) => {
      try {
        const message = JSON.parse(data.toString());
        this.handleClientMessage(clientId, message);
      } catch (error) {
        console.error('Error processing client message:', error);
        ws.send(JSON.stringify({ error: 'Invalid message format' }));
      }
    });

    ws.on('close', () => {
      console.log(`Client ${clientId} disconnected from WebSocket`);
      this.removeClientConnection(clientId, ws);
    });

    ws.on('error', (error) => {
      console.error(`Client ${clientId} WebSocket error:`, error);
      this.removeClientConnection(clientId, ws);
    });
  }

  private removeDriverConnection(driverId: string) {
    const driver = this.drivers.get(driverId);
    if (driver) {
      driver.ws.close();
      this.drivers.delete(driverId);
    }
  }

  private removeClientConnection(clientId: string, ws: WebSocket) {
    const clientSubscriptions = this.clients.get(clientId);
    if (clientSubscriptions) {
      const index = clientSubscriptions.findIndex(sub => sub.ws === ws);
      if (index !== -1) {
        clientSubscriptions.splice(index, 1);
      }
      
      if (clientSubscriptions.length === 0) {
        this.clients.delete(clientId);
      }
    }
  }

  private handleDriverMessage(driverId: string, message: any) {
    switch (message.type) {
      case 'location_update':
        this.handleLocationUpdate(driverId, message.location);
        break;
      case 'mission_status_update':
        this.handleMissionStatusUpdate(driverId, message);
        break;
      default:
        console.log(`Unknown message type from driver ${driverId}:`, message.type);
    }
  }

  private handleClientMessage(clientId: string, message: any) {
    switch (message.type) {
      case 'track_driver':
        this.handleTrackDriver(clientId, message.driverId);
        break;
      case 'stop_tracking':
        this.handleStopTracking(clientId, message.driverId);
        break;
      default:
        console.log(`Unknown message type from client ${clientId}:`, message.type);
    }
  }

  private handleLocationUpdate(driverId: string, location: any) {
    // Broadcast location update to all clients tracking this driver
    this.clients.forEach((subscriptions, clientId) => {
      subscriptions.forEach(subscription => {
        subscription.ws.send(JSON.stringify({
          type: 'driver_location_update',
          driverId,
          location
        }));
      });
    });

    // If tracking service is available, update it
    if (this.trackingService) {
      this.trackingService.emit('location_update', { driverId, location });
    }
  }

  private handleMissionStatusUpdate(driverId: string, message: any) {
    // Broadcast mission status update to client
    const clientId = message.clientId;
    const clientSubscriptions = this.clients.get(clientId);
    
    if (clientSubscriptions) {
      clientSubscriptions.forEach(subscription => {
        subscription.ws.send(JSON.stringify({
          type: 'mission_status_update',
          driverId,
          missionId: message.missionId,
          status: message.status
        }));
      });
    }
  }

  private handleTrackDriver(clientId: string, driverId: string) {
    // Add client to driver's tracking list
    if (!this.drivers.has(driverId)) {
      console.log(`Driver ${driverId} not found for tracking`);
      return;
    }

    // Send current location if available
    const driver = this.drivers.get(driverId);
    if (driver) {
      // In a real implementation, you would get the current location from your database
      // For now, just acknowledge the tracking request
      driver.ws.send(JSON.stringify({
        type: 'tracking_request',
        clientId,
        driverId
      }));
    }
  }

  private handleStopTracking(clientId: string, driverId: string) {
    // Remove client from driver's tracking list
    // This is handled automatically when the client disconnects
    console.log(`Client ${clientId} stopped tracking driver ${driverId}`);
  }

  // Set the tracking service for integration
  public setTrackingService(service: LocationTrackingService) {
    this.trackingService = service;
  }

  // Get the number of connected clients
  public getConnectedClientsCount(): number {
    let count = 0;
    this.clients.forEach(subscriptions => {
      count += subscriptions.length;
    });
    return count;
  }

  // Get the number of connected drivers
  public getConnectedDriversCount(): number {
    return this.drivers.size;
  }

  // Broadcast a message to all clients
  public broadcastToClients(message: any) {
    this.clients.forEach((subscriptions, clientId) => {
      subscriptions.forEach(subscription => {
        subscription.ws.send(JSON.stringify(message));
      });
    });
  }

  // Broadcast a message to all drivers
  public broadcastToDrivers(message: any) {
    this.drivers.forEach((driver, driverId) => {
      driver.ws.send(JSON.stringify(message));
    });
  }

  // Shutdown the WebSocket server
  public shutdown() {
    this.wss.clients.forEach(client => {
      client.close();
    });
    this.wss.close();
  }
}

// Global instance
let websocketManager: WebSocketManager | null = null;

export function getWebSocketManager(): WebSocketManager {
  if (!websocketManager) {
    throw new Error('WebSocket manager not initialized');
  }
  return websocketManager;
}

export function initializeWebSocketManager(server: HttpServer): WebSocketManager {
  if (websocketManager) {
    return websocketManager;
  }
  
  websocketManager = new WebSocketManager(server);
  return websocketManager;
}