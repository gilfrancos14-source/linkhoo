import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { verifyToken } from '@clerk/backend';
import taxiBookingsRouter from '../routes/taxi-bookings';
import { pool } from '../db/pool';
import {
  createTaxiMissionPayment,
  expireStaleTaxiPayments,
  getTaxiMissionPaymentSession,
} from '../services/taxiPayment';
import { buildTestApp, clerkBearer, defaultVerifyToken } from '../testHelpers/supertestApp';
import { requireClerkAuth } from '../middleware/clerkAuth';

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

vi.mock('@clerk/backend', () => ({
  verifyToken: vi.fn(),
  createClerkClient: vi.fn(),
}));

vi.mock('../services/taxiPayment', () => ({
  createTaxiMissionPayment: vi.fn(),
  expireStaleTaxiPayments: vi.fn(),
  getTaxiMissionPaymentSession: vi.fn(),
}));

const app = buildTestApp('/api/taxi-bookings', taxiBookingsRouter, {
  middlewares: [requireClerkAuth],
});

const queryMock = vi.mocked(pool.query);

const MISSION_ID = 'm-1';
const CLERK_USER_ID = 'user_1';

const SESSION = {
  missionId: MISSION_ID,
  reference: 'PAY-2026-TAXI1',
  checkoutUrl: 'https://checkout.pawapay.io/taxi',
  amount: 1750,
  currency: 'XOF',
  amountXof: 1750,
  fxRate: 1,
  expiresAt: '2026-12-16T12:00:00Z',
} as const;

function missionRow(overrides: Record<string, unknown> = {}) {
  return {
    id: MISSION_ID,
    status: 'accepted',
    price: 1750,
    is_paid: false,
    price_finalized_at: '2026-12-16T09:00:00Z',
    payment_reference: 'PAY-2026-TAXI1',
    market: 'CI',
    pickup_address: 'Plateau',
    destination_address: 'Cocody',
    approach_distance_m: 900,
    trip_distance_m: 2600,
    total_distance_m: 3500,
    pricing_source: 'osrm',
    fare_breakdown: { price: 1750, pricePerKm: 500 },
    created_at: '2026-12-16T08:55:00Z',
    client_id: 'c-1',
    driver_id: 'd-1',
    driver_first_name: 'Ali',
    driver_last_name: 'Traoré',
    brand: 'Toyota',
    model: 'Corolla',
    license_plate: 'CI-1234',
    ...overrides,
  };
}

function mockMissionLookup(row: ReturnType<typeof missionRow> | null) {
  queryMock.mockImplementation(async (text: string) => {
    if (text.includes('FROM missions m') && text.includes('clerk_user_id')) {
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 } as never;
    }
    return { rows: [], rowCount: 0 } as never;
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(verifyToken).mockImplementation(defaultVerifyToken);
  vi.mocked(getTaxiMissionPaymentSession).mockResolvedValue(null);
});

describe('GET /api/taxi-bookings/missions/:missionId/summary', () => {
  it('404 quand la mission n’appartient pas au client connecté', async () => {
    mockMissionLookup(null);

    const res = await request(app)
      .get(`/api/taxi-bookings/missions/${MISSION_ID}/summary`)
      .set('Authorization', clerkBearer(CLERK_USER_ID));

    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/introuvable/i);
  });

  it('renvoie le prix définitif, le chauffeur et la session de paiement', async () => {
    mockMissionLookup(missionRow());
    vi.mocked(getTaxiMissionPaymentSession).mockResolvedValue(SESSION);

    const res = await request(app)
      .get(`/api/taxi-bookings/missions/${MISSION_ID}/summary`)
      .set('Authorization', clerkBearer(CLERK_USER_ID));

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      missionId: MISSION_ID,
      status: 'accepted',
      price: 1750,
      priceFinalized: true,
      isPaid: false,
      canPay: true,
      driver: { id: 'd-1', name: 'Ali Traoré' },
      payment: { state: 'checkout', session: { reference: SESSION.reference } },
    });
  });

  it('ne recherche pas de session quand la course est déjà payée', async () => {
    mockMissionLookup(missionRow({ is_paid: true }));

    const res = await request(app)
      .get(`/api/taxi-bookings/missions/${MISSION_ID}/summary`)
      .set('Authorization', clerkBearer(CLERK_USER_ID));

    expect(res.status).toBe(200);
    expect(res.body.isPaid).toBe(true);
    expect(res.body.canPay).toBe(false);
    expect(res.body.payment).toBeNull();
    expect(getTaxiMissionPaymentSession).not.toHaveBeenCalled();
  });
});

describe('POST /api/taxi-bookings/missions/:missionId/payment-session', () => {
  it('404 quand la mission n’appartient pas au client', async () => {
    mockMissionLookup(null);

    const res = await request(app)
      .post(`/api/taxi-bookings/missions/${MISSION_ID}/payment-session`)
      .set('Authorization', clerkBearer(CLERK_USER_ID));

    expect(res.status).toBe(404);
    expect(createTaxiMissionPayment).not.toHaveBeenCalled();
  });

  it('409 tant que le chauffeur n’a pas fixé le prix définitif', async () => {
    mockMissionLookup(missionRow({ price_finalized_at: null }));

    const res = await request(app)
      .post(`/api/taxi-bookings/missions/${MISSION_ID}/payment-session`)
      .set('Authorization', clerkBearer(CLERK_USER_ID));

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('PRICE_NOT_FINALIZED');
    expect(createTaxiMissionPayment).not.toHaveBeenCalled();
  });

  it('répond paid quand la course est déjà réglée', async () => {
    mockMissionLookup(missionRow({ is_paid: true }));

    const res = await request(app)
      .post(`/api/taxi-bookings/missions/${MISSION_ID}/payment-session`)
      .set('Authorization', clerkBearer(CLERK_USER_ID));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ state: 'paid' });
  });

  it('réutilise une session encore valide', async () => {
    mockMissionLookup(missionRow());
    vi.mocked(getTaxiMissionPaymentSession).mockResolvedValue(SESSION);

    const res = await request(app)
      .post(`/api/taxi-bookings/missions/${MISSION_ID}/payment-session`)
      .set('Authorization', clerkBearer(CLERK_USER_ID));

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ state: 'checkout', session: { reference: SESSION.reference } });
    expect(createTaxiMissionPayment).not.toHaveBeenCalled();
  });

  it('crée un checkout PawaPay sur le prix définitif', async () => {
    mockMissionLookup(missionRow());
    vi.mocked(createTaxiMissionPayment).mockResolvedValue(SESSION);

    const res = await request(app)
      .post(`/api/taxi-bookings/missions/${MISSION_ID}/payment-session`)
      .set('Authorization', clerkBearer(CLERK_USER_ID));

    expect(res.status).toBe(200);
    expect(createTaxiMissionPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        missionId: MISSION_ID,
        amountXof: 1750,
        market: 'CI',
        clientId: 'c-1',
      }),
    );
    expect(expireStaleTaxiPayments).toHaveBeenCalledWith(MISSION_ID);
    expect(res.body).toMatchObject({ state: 'checkout', session: { reference: SESSION.reference } });
  });

  it('nettoie un ancien lien expiré puis crée un nouveau checkout', async () => {
    mockMissionLookup(missionRow());
    vi.mocked(getTaxiMissionPaymentSession).mockResolvedValue(null);
    vi.mocked(createTaxiMissionPayment).mockResolvedValue(SESSION);

    const res = await request(app)
      .post(`/api/taxi-bookings/missions/${MISSION_ID}/payment-session`)
      .set('Authorization', clerkBearer(CLERK_USER_ID));

    expect(res.status).toBe(200);
    expect(expireStaleTaxiPayments).toHaveBeenCalledWith(MISSION_ID);
    expect(createTaxiMissionPayment).toHaveBeenCalledTimes(1);
  });
});
