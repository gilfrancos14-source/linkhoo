const env = vi.hoisted(() => {
  process.env.ADMIN_JWT_SECRET = 'taxi-mission-actions-test-secret';
  process.env.DRIVER_JWT_SECRET = 'taxi-mission-actions-test-secret';
  return {};
});
void env;

import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import taxiBookingsRouter from '../routes/taxi-bookings';
import { pool } from '../db/pool';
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
  sendNotification: vi.fn(),
}));

const trackingMock = {
  broadcastToClient: vi.fn(),
  removeSubscriptionForMission: vi.fn(),
  broadcastToDriver: vi.fn(),
};
vi.mock('../services/locationTracking', () => ({
  getTrackingService: () => trackingMock,
}));

const app = buildTestApp('/api/taxi-bookings', taxiBookingsRouter);
const queryMock = vi.mocked(pool.query);

const DRIVER_ID = 'driver-1';
const MISSION_ID = 'm-1';
const driverBearer = () => `Bearer ${createToken({ id: DRIVER_ID, role: 'driver' })}`;

function baseMission(overrides: Record<string, unknown> = {}) {
  return {
    id: MISSION_ID,
    client_id: 'client-1',
    status: 'accepted',
    price: 2000,
    is_paid: true,
    actions: [],
    ...overrides,
  };
}

function mockMissions(mission: Record<string, unknown> | null, opts: { completionRows?: any[] } = {}) {
  queryMock.mockImplementation(async (text: string, params?: unknown[]) => {
    if (text.includes('FROM missions WHERE id = $1 AND driver_id = $2')) {
      return { rows: mission ? [mission] : [], rowCount: mission ? 1 : 0 } as never;
    }
    if (text.includes("SET status = 'completed'")) {
      return { rows: opts.completionRows ?? [], rowCount: (opts.completionRows ?? []).length } as never;
    }
    if (text.includes('SELECT id, device_token FROM clients')) {
      return { rows: [], rowCount: 0 } as never;
    }
    return { rows: [], rowCount: 0, params } as never;
  });
}

function action(actionName: string) {
  return request(app)
    .patch(`/api/taxi-bookings/missions/${MISSION_ID}/action`)
    .set('Authorization', driverBearer())
    .send({ action: actionName });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('PATCH /api/taxi-bookings/missions/:missionId/action — machine à états', () => {
  it('refuse pickup_client tant que la mission n’est pas payée', async () => {
    mockMissions(baseMission({ is_paid: false, actions: [{ action: 'arrived_at_pickup' }] }));

    const res = await action('pickup_client');

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('MISSION_NOT_PAID');
  });

  it('refuse pickup_client sans arrivée confirmée', async () => {
    mockMissions(baseMission({ is_paid: true, actions: [] }));

    const res = await action('pickup_client');

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ARRIVAL_REQUIRED');
  });

  it('refuse pickup_client sur une mission encore pending', async () => {
    mockMissions(baseMission({ status: 'pending', is_paid: false }));

    const res = await action('pickup_client');

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('MISSION_NOT_ACCEPTED');
  });

  it('refuse go_to_destination si la course n’a pas démarré', async () => {
    mockMissions(baseMission({ status: 'accepted' }));

    const res = await action('go_to_destination');

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('MISSION_NOT_STARTED');
  });

  it('refuse arrived_at_pickup sur une mission pending', async () => {
    mockMissions(baseMission({ status: 'pending' }));

    const res = await action('arrived_at_pickup');

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('MISSION_NOT_ACCEPTED');
  });

  it('refuse toute action sur une mission annulée', async () => {
    mockMissions(baseMission({ status: 'cancelled' }));

    const res = await action('go_to_destination');

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('MISSION_CANCELLED');
  });

  it('complétion idempotente : libère le chauffeur sans re-créditer', async () => {
    mockMissions(baseMission({ status: 'completed' }));

    const res = await action('go_to_destination');

    expect(res.status).toBe(200);
    expect(res.body.newStatus).toBe('completed');
    expect(res.body.idempotent).toBe(true);
    expect(queryMock).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE drivers SET is_available = true'),
      [DRIVER_ID],
    );
  });

  it('arrived_at_pickup accepte une mission accepted et diffuse driver_arrived', async () => {
    mockMissions(baseMission({ status: 'accepted', actions: [] }));

    const res = await action('arrived_at_pickup');

    expect(res.status).toBe(200);
    expect(trackingMock.broadcastToClient).toHaveBeenCalledWith(
      'client-1',
      expect.objectContaining({ type: 'driver_arrived', missionId: MISSION_ID }),
    );
  });

  it('pickup_client payé + arrivé passe en in_progress et diffuse mission_started', async () => {
    mockMissions(baseMission({ status: 'accepted', is_paid: true, actions: [{ action: 'arrived_at_pickup' }] }));

    const res = await action('pickup_client');

    expect(res.status).toBe(200);
    expect(res.body.newStatus).toBe('in_progress');
    expect(trackingMock.broadcastToClient).toHaveBeenCalledWith(
      'client-1',
      expect.objectContaining({ type: 'mission_started', missionId: MISSION_ID }),
    );
  });

  it('go_to_destination termine une course payée au moment de la clôture et crédite le chauffeur', async () => {
    mockMissions(baseMission({ status: 'in_progress', is_paid: false }), {
      completionRows: [{ price: 2000, driver_id: DRIVER_ID, is_paid: true }],
    });

    const res = await action('go_to_destination');

    expect(res.status).toBe(200);
    expect(res.body.newStatus).toBe('completed');
    expect(queryMock).toHaveBeenCalledWith(
      expect.stringContaining('balance = COALESCE(balance, 0) + $1'),
      [1700, DRIVER_ID],
    );
  });

  it('go_to_destination terminé en in_progress crédite le chauffeur et diffuse mission_completed', async () => {
    mockMissions(baseMission({ status: 'in_progress' }), {
      completionRows: [{ price: 2000, driver_id: DRIVER_ID }],
    });

    const res = await action('go_to_destination');

    expect(res.status).toBe(200);
    expect(res.body.newStatus).toBe('completed');
    expect(queryMock).toHaveBeenCalledWith(
      expect.stringContaining('balance = COALESCE(balance, 0) + $1'),
      [1700, DRIVER_ID],
    );
    expect(trackingMock.broadcastToClient).toHaveBeenCalledWith(
      'client-1',
      expect.objectContaining({ type: 'mission_completed', missionId: MISSION_ID }),
    );
    expect(trackingMock.removeSubscriptionForMission).toHaveBeenCalledWith('client-1', MISSION_ID);
  });
});
