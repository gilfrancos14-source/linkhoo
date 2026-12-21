import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { verifyToken } from '@clerk/backend';
import taxiBookingsRouter from '../routes/taxi-bookings';
import { pool } from '../db/pool';
import { sendNotification } from '../services/notifications';
import { requestTaxiMissionRefund } from '../services/taxiRefund';
import { requireClerkAuth } from '../middleware/clerkAuth';
import {
  buildTestApp,
  clerkBearer,
  defaultVerifyToken,
} from '../testHelpers/supertestApp';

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

vi.mock('@clerk/backend', () => ({
  verifyToken: vi.fn(),
  createClerkClient: vi.fn(),
}));

vi.mock('../services/taxiRefund', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/taxiRefund')>();
  return {
    ...actual,
    requestTaxiMissionRefund: vi.fn(),
  };
});

const trackingMock = {
  broadcastToClient: vi.fn(),
  broadcastToDriver: vi.fn(),
  removeSubscriptionForMission: vi.fn(),
};
vi.mock('../services/locationTracking', () => ({
  getTrackingService: () => trackingMock,
}));

const app = buildTestApp('/api/taxi-bookings', taxiBookingsRouter, {
  middlewares: [requireClerkAuth],
});

const queryMock = vi.mocked(pool.query);
const MISSION_ID = 'm-1';
const CLIENT_ID = 'c-1';
const CLERK_USER_ID = 'user_1';
const DRIVER_ID = 'd-1';

function missionRow(overrides: Record<string, unknown> = {}) {
  return {
    id: MISSION_ID,
    status: 'accepted',
    price: 2000,
    is_paid: false,
    price_finalized_at: '2026-12-21T09:00:00Z',
    payment_reference: 'PAY-2026-TAXI1',
    market: 'CI',
    pickup_address: 'Plateau',
    destination_address: 'Cocody',
    approach_distance_m: 900,
    trip_distance_m: 2600,
    total_distance_m: 3500,
    pricing_source: 'osrm',
    fare_breakdown: null,
    created_at: '2026-12-21T08:55:00Z',
    client_id: CLIENT_ID,
    driver_id: DRIVER_ID,
    driver_first_name: 'Ali',
    driver_last_name: 'Traoré',
    client_phone_number: '+2250700000000',
    profile_phone: '+2250700000000',
    refund_status: null,
    brand: 'Toyota',
    model: 'Corolla',
    license_plate: 'CI-1234',
    ...overrides,
  };
}

function mockCancel(options: {
  mission?: ReturnType<typeof missionRow> | null;
  cancelledRows?: Array<Record<string, unknown>>;
  clientToken?: string | null;
  driverToken?: string | null;
} = {}) {
  const mission = options.mission === undefined ? missionRow() : options.mission;
  queryMock.mockImplementation(async (text: string, params?: unknown[]) => {
    if (text.includes('FROM missions m') && text.includes('clerk_user_id')) {
      return { rows: mission ? [mission] : [], rowCount: mission ? 1 : 0 } as never;
    }
    if (text.includes("SET status = 'cancelled'") && text.includes('cancelled_reason')) {
      const rows = options.cancelledRows ?? [
        { id: MISSION_ID, is_paid: mission?.is_paid ?? null },
      ];
      return { rows, rowCount: rows.length } as never;
    }
    if (text.includes('SELECT device_token FROM clients')) {
      return {
        rows: [{ device_token: options.clientToken === undefined ? 'tok-client' : options.clientToken }],
        rowCount: 1,
      } as never;
    }
    if (text.includes('SELECT device_token FROM drivers')) {
      return {
        rows: [{ device_token: options.driverToken === undefined ? 'tok-driver' : options.driverToken }],
        rowCount: 1,
      } as never;
    }
    return { rows: [], rowCount: 0, params } as never;
  });
}

function cancelCall() {
  return request(app)
    .patch(`/api/taxi-bookings/missions/${MISSION_ID}/cancel`)
    .set('Authorization', clerkBearer(CLERK_USER_ID));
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
  vi.mocked(verifyToken).mockImplementation(defaultVerifyToken);
  vi.mocked(sendNotification).mockResolvedValue(undefined as never);
});

describe('PATCH /api/taxi-bookings/missions/:missionId/cancel (P0.2)', () => {
  it('client annule pending : 200, chauffeur libéré, événement, push', async () => {
    mockCancel({ mission: missionRow({ status: 'pending' }) });

    const res = await cancelCall();

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      success: true,
      status: 'cancelled',
      refund: { state: 'none' },
    });
    expect(queryMock).toHaveBeenCalledWith(
      expect.stringContaining("SET status = 'cancelled'"),
      [MISSION_ID, CLIENT_ID],
    );
    expect(queryMock).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE drivers d'),
      [DRIVER_ID, MISSION_ID],
    );
    expect(dispatchEvents('cancelled')).toHaveLength(1);
    expect(sendNotification).toHaveBeenCalledWith(
      'tok-client',
      'Course annulée',
      expect.stringContaining('Plateau'),
      { type: 'mission_cancelled', missionId: MISSION_ID },
    );
    expect(sendNotification).toHaveBeenCalledWith(
      'tok-driver',
      'Course annulée par le client',
      expect.stringContaining('Plateau'),
      { type: 'mission_cancelled', missionId: MISSION_ID },
    );
    expect(trackingMock.broadcastToClient).toHaveBeenCalledWith(
      CLIENT_ID,
      expect.objectContaining({ type: 'mission_cancelled', missionId: MISSION_ID, by: 'client' }),
    );
    expect(trackingMock.broadcastToDriver).toHaveBeenCalledWith(
      DRIVER_ID,
      expect.objectContaining({ type: 'mission_cancelled', missionId: MISSION_ID, by: 'client' }),
    );
  });

  it('client annule accepted non payé : 200', async () => {
    mockCancel({ mission: missionRow({ status: 'accepted', is_paid: false }) });

    const res = await cancelCall();

    expect(res.status).toBe(200);
    expect(requestTaxiMissionRefund).not.toHaveBeenCalled();
  });

  it('client annule accepted payé : remboursement demandé', async () => {
    mockCancel({ mission: missionRow({ status: 'accepted', is_paid: true }) });
    vi.mocked(requestTaxiMissionRefund).mockResolvedValue({
      requested: true,
      status: 'processing',
      refundId: 'refund-1',
      clientAmount: 2000,
    });

    const res = await cancelCall();

    expect(res.status).toBe(200);
    expect(requestTaxiMissionRefund).toHaveBeenCalledWith(
      MISSION_ID,
      expect.objectContaining({
        reason: 'client_cancellation',
        reasonDetails: 'Annulation par le client',
        requestedBy: `client:${CLIENT_ID}`,
      }),
    );
    expect(res.body.refund).toMatchObject({ state: 'processing', refundId: 'refund-1' });
  });

  it('déclenche le remboursement si la mission a été payée juste avant l’annulation', async () => {
    mockCancel({
      mission: missionRow({ status: 'accepted', is_paid: false }),
      cancelledRows: [{ id: MISSION_ID, is_paid: true }],
    });
    vi.mocked(requestTaxiMissionRefund).mockResolvedValue({
      requested: true,
      status: 'processing',
      refundId: 'refund-1',
    });

    const res = await cancelCall();

    expect(res.status).toBe(200);
    expect(requestTaxiMissionRefund).toHaveBeenCalledTimes(1);
  });

  it('client annule in_progress : 409 MISSION_IN_PROGRESS', async () => {
    mockCancel({ mission: missionRow({ status: 'in_progress', is_paid: true }) });

    const res = await cancelCall();

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('MISSION_IN_PROGRESS');
    expect(queryMock).not.toHaveBeenCalledWith(
      expect.stringContaining("SET status = 'cancelled'"),
      expect.anything(),
    );
    expect(requestTaxiMissionRefund).not.toHaveBeenCalled();
    // Décision métier : pas de remboursement self-service, mais escalade
    // support tracée (événement dédupliqué côté SQL).
    const escalations = dispatchEvents('support_escalation');
    expect(escalations).toHaveLength(1);
    expect(String(escalations[0][0])).toContain('WHERE NOT EXISTS');
    expect(escalations[0][1]).toEqual([MISSION_ID, DRIVER_ID, expect.any(String)]);
    expect(JSON.parse(String(escalations[0][1]?.[2]))).toMatchObject({
      by: 'client',
      status: 'in_progress',
    });
  });

  it('un autre client ne peut pas annuler : 404', async () => {
    mockCancel({ mission: null });

    const res = await cancelCall();

    expect(res.status).toBe(404);
    expect(queryMock).not.toHaveBeenCalledWith(
      expect.stringContaining("SET status = 'cancelled'"),
      expect.anything(),
    );
    expect(requestTaxiMissionRefund).not.toHaveBeenCalled();
  });

  it('rejeu d’une annulation déjà faite : idempotent sans double événement ni refund', async () => {
    mockCancel({
      mission: missionRow({
        status: 'cancelled',
        is_paid: true,
        refund_status: 'processing',
      }),
    });

    const res = await cancelCall();

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      success: true,
      status: 'cancelled',
      idempotent: true,
      refund: { state: 'processing' },
    });
    expect(
      queryMock.mock.calls.some(
        ([text]) => typeof text === 'string' && text.includes("SET status = 'cancelled'"),
      ),
    ).toBe(false);
    expect(dispatchEvents('cancelled')).toHaveLength(0);
    expect(requestTaxiMissionRefund).not.toHaveBeenCalled();
  });
});
