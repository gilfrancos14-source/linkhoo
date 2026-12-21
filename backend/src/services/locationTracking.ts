import { WebSocket } from 'ws';
import { Server as HttpServer } from 'http';
import { WebSocketServer } from 'ws';
import { EventEmitter } from 'events';
import { pool } from '../db/pool';
import { verifyTokenSync } from '../utils/jwt';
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
 * Auth du socket client. Par défaut (`required`), un client doit fournir un
 * token Clerk. `LOCATION_WS_CLIENT_AUTH=optional` accepte encore l'ancien
 * `?clientId=` seul, le temps de mettre à jour les apps clientes.
 */
function isClientSocketAuthRequired(): boolean {
  const raw = (process.env.LOCATION_WS_CLIENT_AUTH ?? '').trim().toLowerCase();
  return raw !== 'optional';
}

/**
 * Service WebSocket de suivi de position.
 *
 * - Un chauffeur (driverId) publie sa position : l'écriture est déléguée au
 *   service REST (base + historique) puis diffusée aux abonnés.
 * - Un client (token Clerk) reçoit UNIQUEMENT les positions des chauffeurs avec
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
  private driverSockets: Map<string, WebSocket> = new Map();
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
      const token = url.searchParams.get('token');

      // Chauffeur : identité toujours issue du JWT (`?token=...`). Le paramètre
      // `driverId` reste accepté pour la compatibilité mais doit correspondre
      // au token : impossible de publier des positions sous une autre identité.
      if (driverId) {
        const authenticatedDriverId = this.authenticateDriverSocket(token);
        if (!authenticatedDriverId) {
          ws.close(1008, 'Driver authentication required');
          return;
        }
        if (driverId !== authenticatedDriverId) {
          ws.close(1008, 'Invalid driver identity');
          return;
        }
        this.addDriverConnection(authenticatedDriverId, ws);
        return;
      }

      // Client : identité issue du token Clerk (ou `clientId` en mode migration).
      if (clientId) {
        void this.addAuthenticatedClientConnection(ws, clientId, token, url);
        return;
      }

      // Token seul : chauffeur (JWT maison) sinon client (Clerk).
      if (token) {
        const authenticatedDriverId = this.authenticateDriverSocket(token);
        if (authenticatedDriverId) {
          this.addDriverConnection(authenticatedDriverId, ws);
          return;
        }
        void this.addAuthenticatedClientConnection(ws, '', token, url);
        return;
      }

      ws.close(1008, 'Missing driverId or clientId parameter');
    });

    this.wss.on('error', (error) => {
      console.error('WebSocket server error:', error);
    });
  }

  /**
   * Vérifie le JWT chauffeur passé en query (`?token=`).
   * Retourne l'id du chauffeur, ou `null` si le token est absent/invalide.
   */
  private authenticateDriverSocket(token: string | null): string | null {
    if (!token) return null;
    try {
      const decoded = verifyTokenSync(token);
      if (decoded?.role !== 'driver') return null;
      if (typeof decoded.id !== 'string' || !decoded.id) return null;
      return decoded.id;
    } catch {
      return null;
    }
  }

  /**
   * Authentifie un client via son token Clerk et résout son id métier
   * (`clients.id`, celui utilisé par les missions). Sans token, seul le mode
   * migration (`LOCATION_WS_CLIENT_AUTH=optional`) l'accepte.
   */
  private async addAuthenticatedClientConnection(
    ws: WebSocket,
    claimedClientId: string,
    token: string | null,
    url: URL,
  ): Promise<void> {
    let clientId = claimedClientId;

    if (token) {
      const authenticatedClientId = await this.resolveClientIdFromToken(token);
      if (!authenticatedClientId) {
        ws.close(1008, 'Invalid client token');
        return;
      }
      // L'identité fait foi via le token : un `clientId` revendiqué (souvent
      // l'id Clerk côté web) est ignoré, jamais utilisé pour l'autorisation.
      clientId = authenticatedClientId;
    } else if (isClientSocketAuthRequired()) {
      ws.close(1008, 'Client authentication required');
      return;
    }

    if (ws.readyState !== WebSocket.OPEN) return;
    this.addClientConnection(
      clientId,
      ws,
      url.searchParams.get('driverId') ?? undefined,
      url.searchParams.get('missionId') ?? undefined,
    );
  }

  private async resolveClientIdFromToken(token: string): Promise<string | null> {
    try {
      const { verifyToken } = await import('@clerk/backend');
      const payload = await verifyToken(token, {
        secretKey: process.env.CLERK_SECRET_KEY!,
        clockSkewInMs: 60_000,
      });
      if (!payload?.sub) return null;

      const result = await pool.query(
        'SELECT id FROM clients WHERE clerk_user_id = $1 LIMIT 1',
        [payload.sub],
      );
      const id = result.rows[0]?.id;
      return id ? String(id) : null;
    } catch {
      return null;
    }
  }

  private addDriverConnection(driverId: string, ws: WebSocket) {
    console.log(`Driver ${driverId} connected to location tracking`);
    this.driverSockets.set(driverId, ws);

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

        // Notifie les demandes de position en attente (ex. acceptation d'une
        // course avec une position trop ancienne).
        this.emit('driver_location', {
          driverId,
          location: {
            driverId,
            latitude: result.data.location.latitude,
            longitude: result.data.location.longitude,
            timestamp: new Date(result.data.location.timestamp),
            accuracy: result.data.location.accuracy ?? undefined,
            speed: result.data.location.speed ?? undefined,
          } satisfies LocationData,
        });
      } catch (error) {
        console.error('Error processing driver location:', error);
        ws.send(JSON.stringify({ type: 'error', error: 'Failed to process location data' }));
      }
    });

    ws.on('close', () => {
      console.log(`Driver ${driverId} disconnected from location tracking`);
      if (this.driverSockets.get(driverId) === ws) {
        this.driverSockets.delete(driverId);
      }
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
    const base: LocationData = {
      driverId,
      latitude: location.latitude,
      longitude: location.longitude,
      timestamp: new Date(location.timestamp),
      accuracy: location.accuracy ?? undefined,
      speed: location.speed ?? undefined,
    };
    this.driverLocations.set(driverId, base);

    this.broadcastLocationUpdate(driverId, {
      ...base,
      ...(location.missionId ? { missionId: location.missionId } : {}),
      ...(location.etaSeconds != null ? { etaSeconds: location.etaSeconds } : {}),
      ...(location.remainingDistanceMeters != null ? { remainingDistanceMeters: location.remainingDistanceMeters } : {}),
    });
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

  /**
   * Demande une position immédiate au chauffeur s'il est connecté au WebSocket
   * `/api/location/tracking`. Le chauffeur répond par son message de position
   * habituel (`{latitude, longitude}`) : la position est enregistrée en base
   * puis renvoyée ici.
   *
   * Résout `null` si le chauffeur n'est pas connecté ou ne répond pas avant
   * `timeoutMs` — l'appelant décide alors de facturer sans approche.
   */
  public async requestDriverLocation(
    driverId: string,
    timeoutMs: number,
  ): Promise<LocationData | null> {
    const ws = this.driverSockets.get(driverId);
    if (!ws || ws.readyState !== WebSocket.OPEN) return null;

    return new Promise<LocationData | null>((resolve) => {
      let settled = false;

      const finish = (location: LocationData | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.off('driver_location', onLocation);
        resolve(location);
      };

      const onLocation = (payload: { driverId: string; location: LocationData }) => {
        if (payload?.driverId === driverId) finish(payload.location);
      };

      const timer = setTimeout(() => finish(null), Math.max(0, timeoutMs));

      this.on('driver_location', onLocation);

      try {
        ws.send(
          JSON.stringify({
            type: 'location_request',
            reason: 'mission_accept',
            requestedAt: new Date().toISOString(),
          }),
        );
      } catch (error) {
        console.error(`Failed to request location for driver ${driverId}:`, error);
        finish(null);
      }
    });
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

  /** Diffuse un événement au WebSocket du chauffeur s'il est connecté. */
  public broadcastToDriver(driverId: string, payload: Record<string, unknown>): void {
    const ws = this.driverSockets.get(driverId);
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify(payload));
      } catch {
        // socket en cours de fermeture : le push FCM reste le canal fiable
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
