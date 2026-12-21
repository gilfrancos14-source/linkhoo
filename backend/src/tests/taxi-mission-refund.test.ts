const env = vi.hoisted(() => {
  process.env.ADMIN_JWT_SECRET = 'taxi-mission-refund-test-secret';
  process.env.DRIVER_JWT_SECRET = 'taxi-mission-refund-test-secret';
  return {};
});
void env;

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { dbAdmin } from '../config/db';
import { pool } from '../db/pool';
import { sendNotification } from '../services/notifications';
import { createToken } from '../utils/jwt';
import { buildTestApp, fakeChain, useDbTables } from '../testHelpers/supertestApp';
import { chauffeurMissionsRouter } from '../routes/drivers';
import { requestTaxiMissionRefund } from '../services/taxiRefund';

vi.mock('../config/db', async () => {
  const helper = await import('../testHelpers/supertestApp');
  return helper.createDbMock();
});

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

const trackingMock = {
  broadcastToClient: vi.fn(),
  broadcastToDriver: vi.fn(),
  removeSubscriptionForMission: vi.fn(),
};
vi.mock('../services/locationTracking', () => ({
  getTrackingService: () => trackingMock,
}));

const PAWAPAY_ENV: Record<string, string> = {
  PAWAPAY_API_KEY: 'pawapay_api_key_test',
  PAWAPAY_MERCHANT_ID: 'pawapay_merchant_test',
  PAWAPAY_ENV: 'sandbox',
  APP_PUBLIC_URL: 'https://app.linkhoo.test',
};

function setEnv(overrides: Record<string, string | undefined> = {}): void {
  for (const [key, value] of Object.entries({ ...PAWAPAY_ENV, ...overrides })) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

function response(body: unknown, init: { ok?: boolean; status?: number } = {}) {
  return {
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

function stubFetch(
  body: unknown,
  init: { ok?: boolean; status?: number } = {},
): ReturnType<typeof vi.fn> {
  const mock = vi.fn(async () => response(body, init));
  vi.stubGlobal('fetch', mock);
  return mock;
}

const MISSION_ID = 'm-1';
const CLIENT_ID = 'c-1';
const DRIVER_ID = 'd-1';

const MISSION = {
  id: MISSION_ID,
  client_id: CLIENT_ID,
  status: 'accepted',
  is_paid: true,
  payment_reference: 'PAY-2026-TAXI1',
  price: 5_000,
  refund_status: null,
  refunded_amount: 0,
};

const PAYMENT = {
  id: 'pay-1',
  status: 'succeeded',
  amount: 5_000,
  currency: 'XOF',
  provider: 'pawapay',
  provider_payment_id: 'dep_pawapay',
  gerant_clerk_user_id: null,
  market: 'CI',
  reservation_id: null,
  mission_id: MISSION_ID,
  client_id: CLIENT_ID,
  metadata: { mission_id: MISSION_ID },
};

function mockPool(options: {
  mission?: Record<string, unknown> | null;
  cancelRows?: Array<Record<string, unknown>>;
  clientToken?: string | null;
} = {}) {
  const mission = options.mission === undefined ? MISSION : options.mission;
  const queryMock = vi.mocked(pool.query);
  queryMock.mockImplementation(async (text: string, params?: unknown[]) => {
    if (text.includes('FROM missions') && text.includes('WHERE id = $1 AND driver_id = $2')) {
      return { rows: mission ? [mission] : [], rowCount: mission ? 1 : 0 } as never;
    }
    if (text.includes('FROM missions')) {
      return { rows: mission ? [mission] : [], rowCount: mission ? 1 : 0 } as never;
    }
    if (text.includes("SET status = 'cancelled'")) {
      const rows = options.cancelRows ?? [
        { id: MISSION_ID, is_paid: mission?.is_paid ?? null },
      ];
      return { rows, rowCount: rows.length } as never;
    }
    if (text.includes('SELECT device_token FROM clients')) {
      return {
        rows: [{ device_token: options.clientToken ?? null }],
        rowCount: 1,
      } as never;
    }
    return { rows: [], rowCount: 0, params } as never;
  });
  return queryMock;
}

function setupPawaRefund() {
  useDbTables(dbAdmin.from, {
    payments: fakeChain({ data: PAYMENT, error: null }),
    payment_refunds: [
      fakeChain({ data: [], error: null }),
      fakeChain({ data: null, error: null }),
    ],
  });
  vi.mocked(dbAdmin.rpc).mockResolvedValue({
    data: [{ refund_id: 'refund-db-1', already_refunded: 0, remaining: 0 }],
    error: null,
  } as never);
  const fetchMock = stubFetch({
    refundId: 'refund-pawa-1',
    status: 'ACCEPTED',
    amount: '5000',
    currency: 'XOF',
    created: '2026-12-21T10:00:00.000Z',
  });
  return fetchMock;
}

beforeEach(() => {
  vi.clearAllMocks();
  setEnv();
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const key of Object.keys(PAWAPAY_ENV)) delete process.env[key];
});

describe('requestTaxiMissionRefund (P0.1)', () => {
  it('rembourse intégralement une mission taxi sans frais d’annulation', async () => {
    mockPool();
    const fetchMock = setupPawaRefund();

    const outcome = await requestTaxiMissionRefund(MISSION_ID, {
      reason: 'client_cancellation',
      reasonDetails: 'Annulation par le client',
      requestedBy: `client:${CLIENT_ID}`,
    });

    expect(dbAdmin.rpc).toHaveBeenCalledWith(
      'payment_request_refund',
      expect.objectContaining({
        p_payment_id: 'pay-1',
        p_amount: 5_000,
        p_platform_fee: 0,
        p_gerant_fee: 0,
      }),
    );
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toMatchObject({
      depositId: 'dep_pawapay',
      amount: '5000',
      currency: 'XOF',
    });
    expect(vi.mocked(pool.query)).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE missions'),
      [MISSION_ID, 'processing'],
    );
    expect(outcome).toMatchObject({
      requested: true,
      status: 'processing',
      refundId: 'refund-db-1',
      clientAmount: 5_000,
    });
  });

  it('ne redemande rien quand le paiement taxi est déjà remboursé', async () => {
    mockPool();
    useDbTables(dbAdmin.from, {
      payments: fakeChain({ data: PAYMENT, error: null }),
      payment_refunds: fakeChain({
        data: [{ amount: 5_000, policy_snapshot: null }],
        error: null,
      }),
    });

    const outcome = await requestTaxiMissionRefund(MISSION_ID, {
      reason: 'platform_cancellation',
      requestedBy: 'system:payment_webhook',
    });

    expect(outcome).toMatchObject({ requested: false, reason: 'already_refunded' });
    expect(dbAdmin.rpc).not.toHaveBeenCalled();
  });

  it('relie le paiement legacy à la mission avant de rembourser', async () => {
    mockPool();
    const paymentUpdate = fakeChain({ data: null, error: null });
    useDbTables(dbAdmin.from, {
      payments: [
        fakeChain({ data: { ...PAYMENT, mission_id: null }, error: null }),
        paymentUpdate,
        fakeChain({ data: { ...PAYMENT, mission_id: MISSION_ID }, error: null }),
      ],
      payment_refunds: [
        fakeChain({ data: [], error: null }),
        fakeChain({ data: null, error: null }),
      ],
    });
    vi.mocked(dbAdmin.rpc).mockResolvedValue({
      data: [{ refund_id: 'refund-db-1', already_refunded: 0, remaining: 0 }],
      error: null,
    } as never);
    stubFetch({
      refundId: 'refund-pawa-1',
      status: 'ACCEPTED',
      amount: '5000',
      currency: 'XOF',
      created: '2026-12-21T10:00:00.000Z',
    });

    await requestTaxiMissionRefund(MISSION_ID, {
      reason: 'platform_cancellation',
      requestedBy: 'system:payment_webhook',
    });

    expect(paymentUpdate.update).toHaveBeenCalledWith({ mission_id: MISSION_ID });
  });

  it('expose manual_required quand le paiement n’a pas d’identifiant provider', async () => {
    mockPool();
    useDbTables(dbAdmin.from, {
      payments: fakeChain({
        data: { ...PAYMENT, provider_payment_id: null },
        error: null,
      }),
      payment_refunds: [
        fakeChain({ data: [], error: null }),
        fakeChain({ data: null, error: null }),
      ],
    });
    vi.mocked(dbAdmin.rpc).mockResolvedValue({
      data: [{ refund_id: 'refund-db-1', already_refunded: 0, remaining: 0 }],
      error: null,
    } as never);

    const outcome = await requestTaxiMissionRefund(MISSION_ID, {
      reason: 'platform_cancellation',
      requestedBy: 'system:payment_webhook',
    });

    expect(outcome).toMatchObject({
      requested: true,
      status: 'manual_required',
      reason: 'no_provider_payment',
    });
    expect(vi.mocked(pool.query)).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE missions'),
      [MISSION_ID, 'manual_required'],
    );
  });

  it('passe failed et compense la mission quand le provider refuse définitivement', async () => {
    mockPool();
    useDbTables(dbAdmin.from, {
      payments: fakeChain({ data: PAYMENT, error: null }),
      payment_refunds: [
        fakeChain({ data: [], error: null }),
        fakeChain({ data: null, error: null }),
      ],
    });
    vi.mocked(dbAdmin.rpc).mockImplementation(async (fn: string) => {
      if (fn === 'payment_request_refund') {
        return {
          data: [{ refund_id: 'refund-db-1', already_refunded: 0, remaining: 0 }],
          error: null,
        } as never;
      }
      return { data: null, error: null } as never;
    });
    stubFetch({ error: 'solde insuffisant' }, { ok: false, status: 400 });

    const outcome = await requestTaxiMissionRefund(MISSION_ID, {
      reason: 'platform_cancellation',
      requestedBy: 'system:payment_webhook',
    });

    expect(dbAdmin.rpc).toHaveBeenCalledWith('payment_cancel_refund', {
      p_refund_id: 'refund-db-1',
    });
    expect(outcome).toMatchObject({
      requested: true,
      status: 'failed',
      reason: 'provider_refused',
    });
    expect(vi.mocked(pool.query)).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE missions'),
      [MISSION_ID, 'failed'],
    );
  });
});

describe('PATCH /api/chauffeur/missions/:missionId/cancel — remboursement (P0.1/P0.2)', () => {
  const app = buildTestApp('/api/chauffeur/missions', chauffeurMissionsRouter);
  const driverBearer = () => `Bearer ${createToken({ id: DRIVER_ID, role: 'driver' })}`;

  it('annule la mission payée et déclenche le remboursement', async () => {
    const queryMock = mockPool({
      mission: {
        ...MISSION,
        driver_id: DRIVER_ID,
        pickup_address: 'Plateau',
        destination_address: 'Cocody',
      },
      clientToken: 'tok-client',
    });
    setupPawaRefund();

    const res = await request(app)
      .patch(`/api/chauffeur/missions/${MISSION_ID}/cancel`)
      .set('Authorization', driverBearer())
      .send({ reason: 'vehicle_issue' });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      success: true,
      refund: { state: 'processing', refundId: 'refund-db-1' },
    });
    expect(queryMock).toHaveBeenCalledWith(
      expect.stringContaining("SET status = 'cancelled'"),
      [MISSION_ID, DRIVER_ID, 'vehicle_issue'],
    );
    expect(queryMock).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO mission_dispatch_events'),
      expect.arrayContaining([MISSION_ID, DRIVER_ID, 'vehicle_issue']),
    );
    expect(sendNotification).toHaveBeenCalledWith(
      'tok-client',
      'Course annulée par le chauffeur',
      expect.stringContaining('Plateau'),
      { type: 'mission_cancelled', missionId: MISSION_ID },
    );
    expect(trackingMock.broadcastToClient).toHaveBeenCalledWith(
      CLIENT_ID,
      expect.objectContaining({ type: 'mission_cancelled', missionId: MISSION_ID, by: 'driver' }),
    );
  });

  it('annulation chauffeur en cours de course payée : remboursement total + incident', async () => {
    const queryMock = mockPool({
      mission: {
        ...MISSION,
        driver_id: DRIVER_ID,
        status: 'in_progress',
        is_paid: true,
        pickup_address: 'Plateau',
        destination_address: 'Cocody',
      },
      clientToken: 'tok-client',
    });
    setupPawaRefund();

    const res = await request(app)
      .patch(`/api/chauffeur/missions/${MISSION_ID}/cancel`)
      .set('Authorization', driverBearer())
      .send({ reason: 'vehicle_issue' });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      success: true,
      refund: { state: 'processing', refundId: 'refund-db-1' },
    });
    // Remboursement intégral, sans frais de dossier.
    expect(dbAdmin.rpc).toHaveBeenCalledWith(
      'payment_request_refund',
      expect.objectContaining({
        p_payment_id: 'pay-1',
        p_amount: 5_000,
        p_reason: 'platform_cancellation',
        p_platform_fee: 0,
        p_gerant_fee: 0,
        p_reason_details: 'Annulation par le chauffeur en cours de course',
      }),
    );
    const incidents = queryMock.mock.calls.filter(
      ([text, params]) =>
        String(text).includes("'incident'") &&
        String(text).includes('driver_cancelled_in_progress') &&
        Array.isArray(params),
    );
    expect(incidents).toHaveLength(1);
    expect(incidents[0][1]).toEqual([MISSION_ID, DRIVER_ID, expect.any(String)]);
  });

  it('annule sans remboursement une mission non payée : réassigne (P1.6)', async () => {
    const queryMock = mockPool({
      mission: {
        ...MISSION,
        driver_id: DRIVER_ID,
        status: 'accepted',
        is_paid: false,
        pickup_address: 'Plateau',
        destination_address: 'Cocody',
        market: 'CI',
        pickup_lat: 5.3,
        pickup_lng: -4.0,
        declined_driver_ids: [],
        dispatch_attempts: 0,
      },
      clientToken: 'tok-client',
    });

    const res = await request(app)
      .patch(`/api/chauffeur/missions/${MISSION_ID}/cancel`)
      .set('Authorization', driverBearer())
      .send({ reason: 'vehicle_issue' });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, reassigned: false, refund: { state: 'none' } });
    expect(dbAdmin.rpc).not.toHaveBeenCalled();
    expect(queryMock).toHaveBeenCalledWith(
      expect.stringContaining('dispatch_attempts = COALESCE(dispatch_attempts, 0) + 1'),
      [MISSION_ID, DRIVER_ID, 'vehicle_issue'],
    );
    expect(
      queryMock.mock.calls.some(
        ([text]) => typeof text === 'string' && text.includes("SET status = 'cancelled'"),
      ),
    ).toBe(false);
  });

  it('rejeu d’une annulation déjà faite : réponse idempotente sans nouveau remboursement', async () => {
    const queryMock = mockPool({
      mission: {
        ...MISSION,
        driver_id: DRIVER_ID,
        status: 'cancelled',
        refund_status: 'succeeded',
        pickup_address: 'Plateau',
        destination_address: 'Cocody',
      },
      clientToken: 'tok-client',
    });

    const res = await request(app)
      .patch(`/api/chauffeur/missions/${MISSION_ID}/cancel`)
      .set('Authorization', driverBearer())
      .send({ reason: 'vehicle_issue' });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      idempotent: true,
      refund: { state: 'succeeded' },
    });
    expect(
      queryMock.mock.calls.some(
        ([text]) => typeof text === 'string' && text.includes("SET status = 'cancelled'"),
      ),
    ).toBe(false);
    expect(dbAdmin.rpc).not.toHaveBeenCalled();
  });
});
