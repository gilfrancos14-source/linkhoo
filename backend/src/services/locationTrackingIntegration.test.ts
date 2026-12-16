import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { WebSocket } from 'ws';
import locationTrackingRouter from '../routes/location-tracking';
import { LocationTrackingService } from './locationTracking';
import { locationTrackingApiService } from './locationTrackingApi';
import { buildTestApp, clerkToken, defaultVerifyToken } from '../testHelpers/supertestApp';
import { createToken } from '../utils/jwt';
import { verifyToken } from '@clerk/backend';

vi.mock('@clerk/backend', () => ({
  verifyToken: vi.fn(),
  createClerkClient: vi.fn(),
}));

// Le socket chauffeur exige un JWT signé avec le secret chauffeur, comme en prod.
process.env.DRIVER_JWT_SECRET = 'location-tracking-integration-secret';
const driverBearer = (driverId: string) =>
  `Bearer ${createToken({ id: driverId, role: 'driver' })}`;

vi.mock('../db/pool', () => ({
  query: vi.fn(),
  getPool: vi.fn(),
  closePool: vi.fn(),
  shutdownPool: vi.fn(),
  pool: { query: vi.fn(), end: vi.fn() },
}));

import { pool } from '../db/pool';

const mockedQuery = vi.mocked(pool.query);

/** Réponse DB simulée : une seule mission active pour client-1 uniquement. */
function mockDatabase() {
  mockedQuery.mockImplementation(async (text: string, params?: unknown[]) => {
    const sql = text.replace(/\s+/g, ' ').trim();

    if (sql.startsWith('UPDATE drivers SET last_location')) {
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO driver_location_history')) {
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE drivers SET is_available')) {
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('SELECT id FROM clients WHERE clerk_user_id')) {
      const clerkUserId = String(params?.[0] ?? '');
      const id =
        clerkUserId === 'user_client-1'
          ? 'client-1'
          : clerkUserId === 'user_client-2'
            ? 'client-2'
            : null;
      return { rows: id ? [{ id }] : [], rowCount: id ? 1 : 0 };
    }
    if (sql.includes('FROM missions') && sql.includes('client_id')) {
      const clientId = params?.[0];
      const rows = clientId === 'client-1'
        ? [{ id: 'mission-1', driver_id: 'driver-1' }]
        : [];
      return { rows, rowCount: rows.length };
    }
    if (sql.startsWith('SELECT last_location FROM drivers')) {
      return { rows: [{ last_location: null }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
}

function waitForMessage(
  ws: WebSocket,
  predicate: (data: any) => boolean,
  timeoutMs = 3000,
): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Timeout en attente du message WebSocket'));
    }, timeoutMs);

    const onMessage = (raw: Buffer) => {
      const data = JSON.parse(raw.toString());
      if (predicate(data)) {
        cleanup();
        resolve(data);
      }
    };
    const cleanup = () => {
      clearTimeout(timer);
      ws.off('message', onMessage);
    };

    ws.on('message', onMessage);
  });
}

function openWebSocket(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

describe('Intégration suivi de position REST → WebSocket', () => {
  let server: Server;
  let trackingService: LocationTrackingService;
  let port: number;

  beforeAll(async () => {
    mockDatabase();

    // Auth client stricte (token Clerk obligatoire) pour ces tests.
    delete process.env.LOCATION_WS_CLIENT_AUTH;

    const app = buildTestApp('/api/location-tracking', locationTrackingRouter);
    server = createServer(app);
    trackingService = new LocationTrackingService(server);
    // Le même branchement que dans index.ts
    locationTrackingApiService.setBroadcaster(trackingService);

    await new Promise<void>((resolve) => server.listen(0, resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    trackingService.shutdown();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockDatabase();
    vi.mocked(verifyToken).mockImplementation(defaultVerifyToken);
  });

  it('diffuse une position écrite via REST au client qui suit le chauffeur', async () => {
    const ws = await openWebSocket(
      `ws://127.0.0.1:${port}/api/location/tracking?clientId=client-1&token=${clerkToken('user_client-1')}`,
    );

    try {
      // Laisser le temps à l'abonnement aux missions de se faire
      await new Promise((resolve) => setTimeout(resolve, 50));

      const received = waitForMessage(
        ws,
        (data) => data.type === 'location_update' && data.driverId === 'driver-1',
      );

      const response = await request(server)
        .post('/api/location-tracking/update-location')
        .set('Authorization', driverBearer('driver-1'))
        .send({
          driverId: 'driver-1',
          latitude: 5.3277,
          longitude: -4.0331,
          accuracy: 10,
          speed: 30,
        });

      expect(response.status).toBe(200);
      expect(response.body.message).toBe('Location updated successfully');
      expect(response.body.location.latitude).toBe(5.3277);

      const update = await received;
      expect(update.location.longitude).toBe(-4.0331);
      expect(update.missionId).toBeUndefined(); // diffusion générique, pas l'abonnement initial
    } finally {
      ws.close();
    }
  });

  it('ne diffuse PAS la position à un client sans mission active avec le chauffeur', async () => {
    const ws = await openWebSocket(
      `ws://127.0.0.1:${port}/api/location/tracking?clientId=client-2&token=${clerkToken('user_client-2')}`,
    );

    try {
      await new Promise((resolve) => setTimeout(resolve, 50));

      const messages: any[] = [];
      ws.on('message', (raw: Buffer) => messages.push(JSON.parse(raw.toString())));

      await request(server)
        .post('/api/location-tracking/update-location')
        .set('Authorization', driverBearer('driver-1'))
        .send({ driverId: 'driver-1', latitude: 5.3, longitude: -4.0 })
        .expect(200);

      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(
        messages.filter((m) => m.type === 'location_update' && m.driverId === 'driver-1'),
      ).toHaveLength(0);
    } finally {
      ws.close();
    }
  });

  it('un chauffeur WebSocket écrit aussi dans l’historique et reçoit un accusé', async () => {
    const driverId = 'driver-3';
    const ws = await openWebSocket(
      `ws://127.0.0.1:${port}/api/location/tracking?driverId=${driverId}&token=${createToken({ id: driverId, role: 'driver' })}`,
    );

    try {
      const ack = waitForMessage(ws, (data) => data.type === 'location_ack');

      ws.send(
        JSON.stringify({
          driverId: 'driver-3',
          latitude: 5.36,
          longitude: -3.98,
          accuracy: 8,
          speed: 25,
        }),
      );

      await ack;

      const historyInsert = mockedQuery.mock.calls.find(
        ([text]) =>
          typeof text === 'string' &&
          text.includes('INSERT INTO driver_location_history'),
      );
      expect(historyInsert).toBeDefined();
      expect(historyInsert?.[1]).toEqual(
        expect.arrayContaining(['driver-3', expect.stringContaining('5.36')]),
      );
    } finally {
      ws.close();
    }
  });

  it('refuse un client WebSocket sans token Clerk', async () => {
    const code = await new Promise<number>((resolve, reject) => {
      const ws = new WebSocket(
        `ws://127.0.0.1:${port}/api/location/tracking?clientId=client-1`,
      );
      ws.on('close', resolve);
      ws.on('error', reject);
    });

    expect(code).toBe(1008);
  });

  it('ignore le clientId revendiqué : l’identité vient du token Clerk', async () => {
    // `clientId=client-2` est mensonger : seul le token (client-1) fait foi.
    const ws = await openWebSocket(
      `ws://127.0.0.1:${port}/api/location/tracking?clientId=client-2&token=${clerkToken('user_client-1')}`,
    );

    try {
      await new Promise((resolve) => setTimeout(resolve, 50));

      const received = waitForMessage(
        ws,
        (data) => data.type === 'location_update' && data.driverId === 'driver-1',
      );

      await request(server)
        .post('/api/location-tracking/update-location')
        .set('Authorization', driverBearer('driver-1'))
        .send({ driverId: 'driver-1', latitude: 5.34, longitude: -3.97 })
        .expect(200);

      const update = await received;
      expect(update.driverId).toBe('driver-1');
    } finally {
      ws.close();
    }
  });
});
