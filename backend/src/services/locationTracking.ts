import { WebSocket } from 'ws';
import { Server as HttpServer } from 'http';
import { WebSocketServer } from 'ws';
import { EventEmitter } from 'events';
import { pool } from '../db/pool';
import {
  locationTrackingApiService,
  DriverLocationPayload,
} from './locationTrackingApi';

interface LocationData {
  driverId: string;
  latitude: number;
  longitude: number;
  timestamp: Date;
  accuracy?: number;
  speed?: number;
}

interface ClientSubscription {
  clientId: string;
  missionId?: string;
  driverId?: string;
  ws: WebSocket;
}

const ACTIVE_MISSION_STATUSES = "'accepted', 'in_progress'";

/**
 * Service WebSocket de suivi de position.
 *
 * - Un chauffeur (driverId) publie sa position : l'écriture est déléguée au
 *   service REST (base + historique) puis diffusée aux abonnés.
 * - Un client (clientId) reçoit UNIQUEMENT les positions des chauffeurs avec
 *   lesquels il a une mission active (contrôle côté serveur).
 *
 * Le service implémente `DriverLocationBroadcaster` : il suffit de l'injecter
 * dans `locationTrackingApiService` au démarrage pour que les mises à jour
 * REST arrivent aussi sur la carte des clients.
 */
export class LocationTrackingService extends EventEmitter {
  private wss: WebSocketServer;
  private clients: Map<string, ClientSubscription[]> = new Map();
  private driverLocations: Map<string, LocationData> = new Map();
  private heartbeatInterval: NodeJS.Timeout | null = null;

  constructor(server: HttpServer) {
    super();
    this.wss = new WebSocketServer({
      server,
      path: '/api/location/tracking',
    });

    this.setupWebSocketServer();
    this.startHeartbeat();
  }

  private setupWebSocketServer() {
    this.wss.on('connection', (ws: WebSocket, req) => {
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
        this.addClientConnection(
          clientId,
          ws,
          url.searchParams.get('driverId') ?? undefined,
          url.searchParams.get('missionId') ?? undefined,
        );
      }
    });

    this.wss.on('error', (error) => {
      console.error('WebSocket server error:', error);
    });
  }

  private addDriverConnection(driverId: string, ws: WebSocket) {
    console.log(`Driver ${driverId} connected to location tracking`);

    ws.on('message', async (data) => {
      try {
        const payload = JSON.parse(data.toString());

        if (
          typeof payload?.latitude !== 'number' ||
          typeof payload?.longitude !== 'number' ||
          !Number.isFinite(payload.latitude) ||
          !Number.isFinite(payload.longitude)
        ) {
          ws.send(JSON.stringify({ type: 'error', error: 'Invalid location data' }));
          return;
        }

        // Écriture unique : base + historique + diffusion sont centralisées
        // dans le service REST.
        const result = await locationTrackingApiService.updateDriverLocation(driverId, {
          latitude: payload.latitude,
          longitude: payload.longitude,
          accuracy: payload.accuracy,
          speed: payload.speed,
        });

        if (!result.success) {
          ws.send(JSON.stringify({ type: 'error', error: result.message }));
          return;
        }

        ws.send(
          JSON.stringify({
            type: 'location_ack',
            timestamp: result.data.location.timestamp,
          }),
        );
      } catch (error) {
        console.error('Error processing driver location:', error);
        ws.send(JSON.stringify({ type: 'error', error: 'Failed to process location data' }));
      }
    });

    ws.on('close', () => {
      console.log(`Driver ${driverId} disconnected from location tracking`);
      this.driverLocations.delete(driverId);
    });

    ws.on('error', (error) => {
      console.error(`Driver ${driverId} WebSocket error:`, error);
    });
  }

  private addClientConnection(
    clientId: string,
    ws: WebSocket,
    driverId?: string,
    missionId?: string,
  ) {
    console.log(`Client ${clientId} connected to location tracking`);

    if (!this.clients.has(clientId)) {
      this.clients.set(clientId, []);
    }
    this.clients.get(clientId)!.push({ clientId, ws });

    // Abonnement automatique aux missions actives du client (ou au chauffeur
    // demandé explicitement). Les positions sont vérifiées en base avant
    // diffusion : un client ne peut suivre que ses propres chauffeurs.
    void this.subscribeClient(clientId, ws, driverId, missionId);

    ws.on('message', async (data) => {
      try {
        const message = JSON.parse(data.toString());

        if (message.type === 'track_driver' && message.driverId) {
          await this.subscribeClient(clientId, ws, message.driverId, message.missionId);
          return;
        }

        if (message.type === 'stop_tracking' && message.driverId) {
          this.removeSubscription(clientId, ws, message.driverId);
        }
      } catch (error) {
        console.error('Error handling client tracking message:', error);
        ws.send(JSON.stringify({ type: 'error', error: 'Invalid tracking request' }));
      }
    });

    ws.on('close', () => {
      console.log(`Client ${clientId} disconnected from location tracking`);
      this.removeClientConnection(clientId, ws);
    });

    ws.on('error', (error) => {
      console.error(`Client ${clientId} WebSocket error:`, error);
    });
  }

  public async subscribeClient(
    clientId: string,
    ws: WebSocket,
    driverId?: string,
    missionId?: string,
  ): Promise<void> {
    try {
      let query = `SELECT id, driver_id FROM missions
                   WHERE client_id = $1 AND status IN (${ACTIVE_MISSION_STATUSES})`;
      const params: string[] = [clientId];

      if (driverId) {
        query += ' AND driver_id = $2';
        params.push(driverId);
      }
      if (missionId) {
        query += ' AND id = $3';
        params.push(missionId);
      }
      query += ' ORDER BY created_at DESC';

      const result = await pool.query(query, params);
      if (!result?.rows) return;

      if (driverId && result.rows.length === 0) {
        ws.send(JSON.stringify({ type: 'error', error: 'Access denied to this driver' }));
        return;
      }

      for (const mission of result.rows) {
        const trackedDriverId = mission.driver_id as string;
        const trackedMissionId = mission.id as string;

        const subscriptions = this.clients.get(clientId) ?? [];
        const alreadySubscribed = subscriptions.some(
          (sub) => sub.driverId === trackedDriverId && sub.missionId === trackedMissionId,
        );

        if (!alreadySubscribed) {
          subscriptions.push({
            clientId,
            missionId: trackedMissionId,
            driverId: trackedDriverId,
            ws,
          });
          this.clients.set(clientId, subscriptions);
        }

        const location = await this.getDriverLocation(trackedDriverId);
        if (location) {
          ws.send(
            JSON.stringify({
              type: 'location_update',
              driverId: trackedDriverId,
              missionId: trackedMissionId,
              location,
            }),
          );
        }
      }
    } catch (error) {
      console.error('Error subscribing client to driver tracking:', error);
    }
  }

  private removeSubscription(clientId: string, ws: WebSocket, driverId: string) {
    const subscriptions = this.clients.get(clientId);
    if (!subscriptions) return;

    this.clients.set(
      clientId,
      subscriptions.filter((sub) => !(sub.ws === ws && sub.driverId === driverId)),
    );
  }

  private removeClientConnection(clientId: string, ws: WebSocket) {
    const subscriptions = this.clients.get(clientId);
    if (!subscriptions) return;

    const remaining = subscriptions.filter((sub) => sub.ws !== ws);
    if (remaining.length === 0) {
      this.clients.delete(clientId);
    } else {
      this.clients.set(clientId, remaining);
    }
  }

  /**
   * Point d'entrée du broadcaster injecté dans le service REST. Déclenche la
   * diffusion vers les seuls clients autorisés à suivre ce chauffeur.
   */
  public broadcastDriverLocation(driverId: string, location: DriverLocationPayload): void {
    this.driverLocations.set(driverId, {
      driverId,
      latitude: location.latitude,
      longitude: location.longitude,
      timestamp: new Date(location.timestamp),
      accuracy: location.accuracy ?? undefined,
      speed: location.speed ?? undefined,
    });

    this.broadcastLocationUpdate(driverId, this.driverLocations.get(driverId)!);
  }

  public broadcastTrackingUpdate(driverId: string, location: LocationData & { missionId?: string; etaSeconds?: number; remainingDistanceMeters?: number; isStale?: boolean }) {
    this.broadcastLocationUpdate(driverId, location);
  }

  private broadcastLocationUpdate(driverId: string, location: LocationData & { missionId?: string; etaSeconds?: number; remainingDistanceMeters?: number; isStale?: boolean }) {
    const message = JSON.stringify({ type: 'location_update', driverId, location });

    this.clients.forEach((subscriptions) => {
      subscriptions.forEach((subscription) => {
        // Filtrage par mission : aucun client ne reçoit la position d'un
        // chauffeur qu'il ne suit pas.
        if (subscription.driverId !== driverId) return;
        if (subscription.ws.readyState === WebSocket.OPEN) {
          subscription.ws.send(message);
        }
      });
    });
  }

  private startHeartbeat() {
    this.heartbeatInterval = setInterval(() => {
      this.wss.clients.forEach((client) => {
        if (client.readyState === WebSocket.OPEN) {
          client.ping();
        }
      });
    }, 30000);
  }

  async getDriverLocation(driverId: string): Promise<LocationData | null> {
    const cachedLocation = this.driverLocations.get(driverId);
    if (cachedLocation) {
      return cachedLocation;
    }

    const result = await pool.query(
      'SELECT last_location FROM drivers WHERE id = $1',
      [driverId],
    );

    if (result.rows.length > 0 && result.rows[0].last_location) {
      return JSON.parse(result.rows[0].last_location);
    }

    return null;
  }

  /** Vérifie qu'un client a une mission active avec ce chauffeur. */
  async trackDriver(clientId: string, driverId: string): Promise<boolean> {
    try {
      const missionResult = await pool.query(
        `SELECT id FROM missions
         WHERE client_id = $1 AND driver_id = $2
           AND status IN (${ACTIVE_MISSION_STATUSES})`,
        [clientId, driverId],
      );

      if (missionResult.rows.length === 0) {
        return false;
      }

      const location = await this.getDriverLocation(driverId);
      const subscriptions = this.clients.get(clientId);
      if (location && subscriptions) {
        subscriptions.forEach((subscription) => {
          if (subscription.driverId !== driverId) return;
          if (subscription.ws.readyState === WebSocket.OPEN) {
            subscription.ws.send(
              JSON.stringify({
                type: 'location_update',
                driverId,
                missionId: missionResult.rows[0].id,
                location,
              }),
            );
          }
        });
      }

      return true;
    } catch (error) {
      console.error('Error tracking driver:', error);
      return false;
    }
  }

  async stopTracking(clientId: string, _driverId?: string): Promise<void> {
    this.clients.delete(clientId);
  }

  /** Retourne le socket ouvert d'un client connecté (si présent). */
  public getClientSocket(clientId: string): WebSocket | undefined {
    const subscriptions = this.clients.get(clientId);
    const open = subscriptions?.find((s) => s.ws.readyState === WebSocket.OPEN);
    return open?.ws;
  }

  /**
   * Diffuse un événement arbitraire vers tous les abonnés d'un client
   * (mission_accepted, mission_completed, driver_arrived, …).
   */
  public broadcastToClient(clientId: string, payload: Record<string, unknown>): void {
    const subscriptions = this.clients.get(clientId);
    if (!subscriptions) return;
    const message = JSON.stringify(payload);
    for (const subscription of subscriptions) {
      if (subscription.ws.readyState === WebSocket.OPEN) {
        subscription.ws.send(message);
      }
    }
  }

  /**
   * Retire l'abonnement d'un client à une mission précise (fin de mission).
   */
  public removeSubscriptionForMission(clientId: string, missionId: string): void {
    const subscriptions = this.clients.get(clientId);
    if (!subscriptions) return;
    const remaining = subscriptions.filter((s) => s.missionId !== missionId);
    if (remaining.length === 0) {
      this.clients.delete(clientId);
    } else {
      this.clients.set(clientId, remaining);
    }
  }

  public shutdown() {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
    }
    this.wss.close();
  }
}

let trackingService: LocationTrackingService | null = null;

export function getTrackingService(): LocationTrackingService {
  if (!trackingService) {
    throw new Error('Tracking service not initialized');
  }
  return trackingService;
}

export function initializeTrackingService(server: HttpServer): LocationTrackingService {
  if (trackingService) {
    return trackingService;
  }

  trackingService = new LocationTrackingService(server);
  return trackingService;
}
