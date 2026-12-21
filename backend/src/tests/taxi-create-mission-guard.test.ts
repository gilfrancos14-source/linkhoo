import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { verifyToken } from '@clerk/backend';
import taxiBookingsRouter from '../routes/taxi-bookings';
import { pool } from '../db/pool';
import { sendNotification } from '../services/notifications';
import { requireClerkAuth } from '../middleware/clerkAuth';
import {
  buildTestApp,
  clerkBearer,
  defaultVerifyToken,
} from '../testHelpers/supertestApp';

vi.mock('../db/pool', () => ({
  pool: { query: vi.fn(), connect: vi.fn() },
  getPool: vi.fn(),
  query: vi.fn(),
  closePool: vi.fn(),
  shutdownPool: vi.fn(),
}));

vi.mock('../services/notifications', () => ({
  sendNotification: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@clerk/backend', () => ({
  verifyToken: vi.fn(),
  createClerkClient: vi.fn(),
}));

vi.mock('../services/taxiPricing', () => {
  class DistanceUnavailableError extends Error {
    status = 503;
    code = 'DISTANCE_PROVIDER_UNAVAILABLE';
    constructor(message: string) { super(message); this.name = 'DistanceUnavailableError'; }
  }
  return {
    DistanceUnavailableError,
    calculateTaxiFare: vi.fn(async () => ({
      price: 2500,
      currency: 'XOF',
      approachDistanceMeters: 1000,
      tripDistanceMeters: 5000,
      totalDistanceMeters: 6000,
      estimatedDurationMinutes: 15,
      pricingSource: 'osrm',
      breakdown: { source: 'osrm' },
    })),
    estimateRouteLeg: vi.fn(),
    getTaxiFareConfigAsync: vi.fn(),
    isValidLatLng: (p: { lat: number; lng: number }) =>
      Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180,
    parseDriverLocation: vi.fn(() => null),
  };
});

vi.mock('../services/geocoding', () => ({
  geocodeAddress: vi.fn(async () => null),
}));

const app = buildTestApp('/api/taxi-bookings', taxiBookingsRouter, {
  middlewares: [requireClerkAuth],
});

const queryMock = vi.mocked(pool.query);
const connectMock = vi.mocked(pool.connect);
const DRIVER_ID = 'driver-1';
const VEHICLE_ID = 'vehicle-1';
const CLIENT_ID = 'client-1';

const baseBody = {
  vehicleId: VEHICLE_ID,
  pickupAddress: 'Plateau',
  destinationAddress: 'Cocody',
  pickupTime: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
  clientPhoneNumber: '+2250700000000',
  pickupLat: 5.35,
  pickupLng: -4.02,
  destinationLat: 5.36,
  destinationLng: -3.99,
  market: 'CI',
};

function mockClientQuery(responses: Array<{ rows?: unknown[]; rowCount?: number }>) {
  const fn = vi.fn();
  for (const r of responses) {
    fn.mockResolvedValueOnce({ rows: r.rows ?? [], rowCount: r.rowCount ?? (r.rows?.length ?? 0) });
  }
  fn.mockResolvedValue({ rows: [], rowCount: 0 });
  return { query: fn, release: vi.fn() };
}

function mockPoolForCreate(opts: { activeMission?: boolean; isAvailable?: boolean }) {
  queryMock.mockImplementation(async (text: string) => {
    if (String(text).includes('WITH expired AS')) return { rows: [], rowCount: 0 } as never; // expireStalePendingMissions
    if (String(text).includes('FROM clients') && String(text).includes('clerk_user_id')) {
      return { rows: [{ id: CLIENT_ID, email: 'c@test.ci' }], rowCount: 1 } as never;
    }
    if (String(text).includes('FROM vehicles v') && String(text).includes('JOIN drivers d')) {
      return {
        rows: [
          {
            id: VEHICLE_ID,
            brand: 'Toyota',
            model: 'Yaris',
            year: 2020,
            driver_id: DRIVER_ID,
            first_name: 'Ali',
            last_name: 'Traore',
            device_token: 'tok-driver',
            last_location: null,
            driver_market: 'CI',
          },
        ],
        rowCount: 1,
      } as never;
    }
    return { rows: [], rowCount: 0 } as never;
  });

  const client = mockClientQuery([
    { rows: [] }, // BEGIN
    { rows: [{ id: DRIVER_ID, status: 'active', is_available: opts.isAvailable ?? true }], rowCount: 1 }, // lock
    opts.activeMission
      ? { rows: [{ '?column?': 1 }], rowCount: 1 }
      : { rows: [], rowCount: 0 }, // active mission check
    ...(opts.activeMission ? [{ rows: [] }] : [{ rows: [{ id: 'mission-new' }], rowCount: 1 }, { rows: [] }]), // ROLLBACK or INSERT+COMMIT
  ]);
  connectMock.mockResolvedValue(client as never);
  return client;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(verifyToken).mockImplementation(defaultVerifyToken);
});

describe('POST /api/taxi-bookings/create-mission — P1.1 anti double-booking', () => {
  it('refuse 409 DRIVER_BUSY quand le chauffeur a déjà une mission active', async () => {
    const client = mockPoolForCreate({ activeMission: true, isAvailable: true });

    const res = await request(app)
      .post('/api/taxi-bookings/create-mission')
      .set('Authorization', clerkBearer('user_1'))
      .send(baseBody);

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('DRIVER_BUSY');
    expect(sendNotification).not.toHaveBeenCalled();
    expect(client.release).toHaveBeenCalled();
  });

  it('refuse 409 DRIVER_BUSY quand le chauffeur n’est pas disponible', async () => {
    const client = mockPoolForCreate({ activeMission: false, isAvailable: false });

    const res = await request(app)
      .post('/api/taxi-bookings/create-mission')
      .set('Authorization', clerkBearer('user_1'))
      .send(baseBody);

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('DRIVER_BUSY');
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it('crée la mission quand le chauffeur est libre (transaction COMMIT)', async () => {
    const client = mockPoolForCreate({ activeMission: false, isAvailable: true });

    const res = await request(app)
      .post('/api/taxi-bookings/create-mission')
      .set('Authorization', clerkBearer('user_1'))
      .send(baseBody);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      missionId: 'mission-new',
      priceFinalized: false,
      payment: { state: 'awaiting_acceptance' },
    });
    expect(sendNotification).toHaveBeenCalledWith(
      'tok-driver',
      'Nouvelle demande de course',
      expect.any(String),
      { type: 'mission_request', missionId: 'mission-new' },
    );
    expect(client.query).toHaveBeenCalledWith('BEGIN');
    expect(client.query).toHaveBeenCalledWith('COMMIT');
    expect(client.release).toHaveBeenCalled();
  });

  it('refuse 400 PICKUP_TIME_TOO_SOON quand la prise en charge est trop proche', async () => {
    mockPoolForCreate({ activeMission: false, isAvailable: true });

    const res = await request(app)
      .post('/api/taxi-bookings/create-mission')
      .set('Authorization', clerkBearer('user_1'))
      .send({ ...baseBody, pickupTime: new Date(Date.now() + 60 * 1000).toISOString() });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PICKUP_TIME_TOO_SOON');
    expect(connectMock).not.toHaveBeenCalled();
  });

  it('refuse 409 SCHEDULED_RIDES_NOT_SUPPORTED quand la course est planifiée trop loin', async () => {
    mockPoolForCreate({ activeMission: false, isAvailable: true });

    const res = await request(app)
      .post('/api/taxi-bookings/create-mission')
      .set('Authorization', clerkBearer('user_1'))
      .send({ ...baseBody, pickupTime: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString() });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('SCHEDULED_RIDES_NOT_SUPPORTED');
    expect(connectMock).not.toHaveBeenCalled();
  });

  it('refuse 400 MARKET_MISMATCH quand le marché demandé ne correspond pas au chauffeur', async () => {
    mockPoolForCreate({ activeMission: false, isAvailable: true });

    const res = await request(app)
      .post('/api/taxi-bookings/create-mission')
      .set('Authorization', clerkBearer('user_1'))
      .send({ ...baseBody, market: 'BJ' });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('MARKET_MISMATCH');
    expect(connectMock).not.toHaveBeenCalled();
  });
});
