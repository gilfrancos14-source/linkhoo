const env = vi.hoisted(() => {
  process.env.ADMIN_JWT_SECRET = 'driver-mission-dispatch-test-secret';
  process.env.DRIVER_JWT_SECRET = 'driver-mission-dispatch-test-secret';
  return {};
});
void env;

import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { chauffeurMissionsRouter } from '../routes/drivers';
import { pool } from '../db/pool';
import { sendNotification } from '../services/notifications';
import {
  notifyClientTaxiNoDriver,
  notifyClientTaxiReassigned,
} from '../services/clientNotifications';
import { createToken } from '../utils/jwt';
import { buildTestApp } from '../testHelpers/supertestApp';

vi.mock('../db/pool', () => ({
  pool: { query: vi.fn() },
  getPool: vi.fn(),
  query: vi.fn(),
  closePool: vi.fn(),
  shutdownPool: vi.fn(),
}));

vi.mock('../services/notifications', () => ({
  sendNotification: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../services/clientNotifications', () => ({
  notifyClientTaxiAccepted: vi.fn().mockResolvedValue(true),
  notifyClientTaxiReassigned: vi.fn().mockResolvedValue(true),
  notifyClientTaxiNoDriver: vi.fn().mockResolvedValue(true),
}));

const trackingMock = {
  broadcastToClient: vi.fn(),
  removeSubscriptionForMission: vi.fn(),
  broadcastToDriver: vi.fn(),
  requestDriverLocation: vi.fn(),
};
vi.mock('../services/locationTracking', () => ({
  getTrackingService: () => trackingMock,
}));

const app = buildTestApp('/api/chauffeur/missions', chauffeurMissionsRouter);
const queryMock = vi.mocked(pool.query);
const notifyMock = vi.mocked(sendNotification);
const notifyReassignedMock = vi.mocked(notifyClientTaxiReassigned);
const notifyNoDriverMock = vi.mocked(notifyClientTaxiNoDriver);

const DRIVER_ID = 'driver-1';
const REPLACEMENT_DRIVER_ID = 'driver-2';
const MISSION_ID = 'm-1';
const CLIENT_ID = 'client-1';
const driverBearer = () => `Bearer ${createToken({ id: DRIVER_ID, role: 'driver' })}`;

function mission(overrides: Record<string, unknown> = {}) {
  return {
    id: MISSION_ID,
    client_id: CLIENT_ID,
    status: 'pending',
    market: 'CI',
    pickup_address: 'Plateau',
    destination_address: 'Cocody',
    price: 2000,
    driver_id: DRIVER_ID,
    vehicle_id: 'vehicle-1',
    declined_driver_ids: [],
    dispatch_attempts: 0,
    pickup_lat: 5.32,
    pickup_lng: -4.02,
    ...overrides,
  };
}

interface DispatchMockOptions {
  mission?: Record<string, unknown> | null;
  replacement?: Record<string, unknown> | null;
  clientToken?: string | null;
}

function mockDispatch(opts: DispatchMockOptions = {}) {
  const row = opts.mission === undefined ? mission() : opts.mission;
  queryMock.mockImplementation(async (text: string) => {
    if (text.includes('FROM missions') && text.includes('WHERE id = $1 AND driver_id = $2')) {
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 } as never;
    }
    if (text.includes('SELECT v.id AS vehicle_id')) {
      return {
        rows: opts.replacement ? [opts.replacement] : [],
        rowCount: opts.replacement ? 1 : 0,
      } as never;
    }
    if (text.includes('UPDATE missions') && text.includes("RETURNING id")) {
      return { rows: [{ id: MISSION_ID }], rowCount: 1 } as never;
    }
    if (text.includes('UPDATE missions')) {
      return { rows: [], rowCount: 1 } as never;
    }
    if (text.includes('SELECT email, device_token FROM clients')) {
      return {
        rows: [{ email: 'client@example.com', device_token: opts.clientToken ?? null }],
        rowCount: 1,
      } as never;
    }
    if (text.includes('SELECT device_token FROM clients')) {
      return {
        rows: [{ device_token: opts.clientToken ?? null }],
        rowCount: 1,
      } as never;
    }
    return { rows: [], rowCount: 0 } as never;
  });
}

function declineCall() {
  return request(app)
    .patch(`/api/chauffeur/missions/${MISSION_ID}/decline`)
    .set('Authorization', driverBearer())
    .send({ reason: 'too_far' });
}

function cancelCall() {
  return request(app)
    .patch(`/api/chauffeur/missions/${MISSION_ID}/cancel`)
    .set('Authorization', driverBearer())
    .send({ reason: 'vehicle_issue' });
}

function dispatchEvents(eventType: string) {
  return queryMock.mock.calls.filter(
    ([text, params]) =>
      String(text).includes('INSERT INTO mission_dispatch_events') &&
      String(text).includes(`'${eventType}'`) &&
      Array.isArray(params),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  notifyMock.mockResolvedValue(undefined);
  notifyReassignedMock.mockResolvedValue(true);
  notifyNoDriverMock.mockResolvedValue(true);
});

describe('PATCH /api/chauffeur/missions/:missionId/decline (surface canonique)', () => {
  it('refuse et réassigne à un chauffeur disponible par proximité', async () => {
    mockDispatch({
      replacement: {
        vehicle_id: 'vehicle-2',
        driver_id: REPLACEMENT_DRIVER_ID,
        device_token: 'tok-driver-2',
        first_name: 'Awa',
        last_name: 'Traoré',
        brand: 'Toyota',
        model: 'Corolla',
        license_plate: 'AB-123-CD',
      },
      clientToken: 'tok-client',
    });

    const res = await declineCall();

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, reassigned: true });
    expect(dispatchEvents('declined')).toHaveLength(1);
    expect(dispatchEvents('declined')[0][1]).toEqual([MISSION_ID, DRIVER_ID, 'too_far', expect.any(String)]);
    expect(dispatchEvents('reassigned')).toHaveLength(1);
    expect(notifyMock).toHaveBeenCalledWith(
      'tok-driver-2',
      'Nouvelle demande de course',
      expect.stringContaining('Plateau à Cocody'),
      { type: 'mission_request', missionId: MISSION_ID },
    );
    expect(notifyMock).toHaveBeenCalledWith(
      'tok-client',
      'Nouveau chauffeur assigné',
      expect.stringContaining(
        'Votre chauffeur a décliné. Nouveau chauffeur : Awa Traoré — Toyota Corolla (AB-123-CD).',
      ),
      { type: 'mission_reassigning', missionId: MISSION_ID },
    );
    expect(notifyReassignedMock).toHaveBeenCalledWith({
      missionId: MISSION_ID,
      driverId: REPLACEMENT_DRIVER_ID,
      clientEmail: 'client@example.com',
      driverLabel: 'Awa Traoré — Toyota Corolla (AB-123-CD)',
      cancelled: false,
      redispatch: false,
      market: 'CI',
    });
    expect(notifyNoDriverMock).not.toHaveBeenCalled();
  });

  it('sans chauffeur disponible : notifie le client et journalise dispatch_pending', async () => {
    mockDispatch({ replacement: null, clientToken: 'tok-client' });

    const res = await declineCall();

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, reassigned: false });
    expect(res.body.message).toBe('Mission refusée. En attente de réassignation.');
    expect(dispatchEvents('reassigned')).toHaveLength(0);
    expect(dispatchEvents('dispatch_pending')).toHaveLength(1);
    expect(notifyMock).toHaveBeenCalledWith(
      'tok-client',
      'Recherche de chauffeur en cours',
      expect.stringContaining('Nous recherchons un autre chauffeur disponible.'),
      { type: 'mission_declined_pending', missionId: MISSION_ID },
    );
    expect(notifyNoDriverMock).toHaveBeenCalledWith({
      missionId: MISSION_ID,
      fromDriverId: DRIVER_ID,
      clientEmail: 'client@example.com',
      cancelled: false,
      market: 'CI',
    });
    expect(notifyReassignedMock).not.toHaveBeenCalled();
  });

  it('refuse une mission qui n’est plus pending (409)', async () => {
    mockDispatch({ mission: mission({ status: 'accepted' }) });

    const res = await declineCall();

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('MISSION_NOT_PENDING');
    expect(notifyMock).not.toHaveBeenCalled();
  });

  it('retourne 404 si la mission n’appartient pas au chauffeur', async () => {
    mockDispatch({ mission: null });

    const res = await declineCall();

    expect(res.status).toBe(404);
  });
});

describe('PATCH /api/chauffeur/missions/:missionId/cancel (surface canonique)', () => {
  it('chauffeur annule une mission acceptée non payée : réassigne au lieu d’annuler (P1.6)', async () => {
    mockDispatch({ mission: mission({ status: 'accepted', is_paid: false }), clientToken: 'tok-client', replacement: null });

    const res = await cancelCall();

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      success: true,
      reassigned: false,
      refund: { state: 'none' },
    });
    expect(res.body.message).toContain('Recherche');
    expect(queryMock).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE missions'),
      expect.arrayContaining([MISSION_ID, DRIVER_ID]),
    );
    expect(dispatchEvents('declined')).toHaveLength(1);
    expect(dispatchEvents('cancelled')).toHaveLength(0);
    expect(notifyMock).toHaveBeenCalledWith(
      'tok-client',
      'Recherche de chauffeur en cours',
      expect.stringContaining('Votre chauffeur a annulé.'),
      { type: 'mission_declined_pending', missionId: MISSION_ID },
    );
    expect(notifyNoDriverMock).toHaveBeenCalledWith({
      missionId: MISSION_ID,
      fromDriverId: DRIVER_ID,
      clientEmail: 'client@example.com',
      cancelled: true,
      market: 'CI',
    });
  });

  it('chauffeur annule une mission non payée : réassigne avec les détails du nouveau chauffeur', async () => {
    mockDispatch({
      mission: mission({ status: 'accepted', is_paid: false }),
      clientToken: 'tok-client',
      replacement: {
        vehicle_id: 'vehicle-2',
        driver_id: REPLACEMENT_DRIVER_ID,
        device_token: 'tok-driver-2',
        first_name: 'Awa',
        last_name: 'Traoré',
        brand: 'Toyota',
        model: 'Corolla',
        license_plate: 'AB-123-CD',
      },
    });

    const res = await cancelCall();

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, reassigned: true });
    expect(dispatchEvents('reassigned')).toHaveLength(1);
    expect(notifyMock).toHaveBeenCalledWith(
      'tok-client',
      'Nouveau chauffeur assigné',
      expect.stringContaining(
        'Votre chauffeur a annulé. Nouveau chauffeur : Awa Traoré — Toyota Corolla (AB-123-CD).',
      ),
      { type: 'mission_reassigning', missionId: MISSION_ID },
    );
    expect(notifyReassignedMock).toHaveBeenCalledWith(
      expect.objectContaining({
        missionId: MISSION_ID,
        driverId: REPLACEMENT_DRIVER_ID,
        cancelled: true,
        redispatch: false,
      }),
    );
  });

  it('refuse d’annuler une mission déjà terminée (409)', async () => {
    mockDispatch({ mission: mission({ status: 'completed' }) });

    const res = await cancelCall();

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('MISSION_NOT_CANCELLABLE');
    expect(notifyMock).not.toHaveBeenCalled();
  });

  it('annule une mission en cours et journalise un incident chauffeur', async () => {
    mockDispatch({ mission: mission({ status: 'in_progress', is_paid: true }), clientToken: 'tok-client' });

    const res = await cancelCall();

    expect(res.status).toBe(200);
    expect(dispatchEvents('cancelled')).toHaveLength(1);
    const incidents = dispatchEvents('incident');
    expect(incidents).toHaveLength(1);
    expect(String(incidents[0][0])).toContain("'driver_cancelled_in_progress'");
    expect(String(incidents[0][0])).toContain('WHERE NOT EXISTS');
    expect(incidents[0][1]).toEqual([MISSION_ID, DRIVER_ID, expect.any(String)]);
    expect(JSON.parse(String(incidents[0][1]?.[2]))).toMatchObject({
      by: 'driver',
      previousStatus: 'in_progress',
      refund: 'full',
    });
  });

  it('retourne 404 si la mission est inconnue du chauffeur', async () => {
    mockDispatch({ mission: null });

    const res = await cancelCall();

    expect(res.status).toBe(404);
  });
});
