import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dbAdmin } from '../config/db';
import { pool } from '../db/pool';
import { createCheckout } from '../payments/service/checkout';
import {
  createTaxiMissionPayment,
  expireStaleTaxiPayments,
  getTaxiMissionPaymentSession,
  isTaxiMissionPaid,
} from './taxiPayment';
import { fakeChain, useDbTables } from '../testHelpers/supertestApp';

vi.mock('../config/db', async () => {
  const helper = await import('../testHelpers/supertestApp');
  return helper.createDbMock();
});

vi.mock('../db/pool', () => ({
  pool: { query: vi.fn() },
  getPool: () => ({ query: vi.fn() }),
}));

vi.mock('../payments/service/checkout', () => ({
  createCheckout: vi.fn(),
}));

vi.mock('../payments/pawapay/config', async (importOriginal) => {
  const actual = await importOriginal<any>();
  return {
    ...actual,
    getPawapayConfig: vi.fn(() => ({
      apiKey: 'key', merchantId: 'merchant', environment: 'sandbox',
      baseUrl: 'http://localhost:5000', verifyCallbacks: false,
      timeoutMs: 1000, checkoutTtlMinutes: 30, applyEvents: false,
    })),
  };
});

describe('createTaxiMissionPayment', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CINETPAY_API_KEY = 'cinetpay_key_test';
    process.env.CINETPAY_SITE_ID = 'cinetpay_site_test';
    process.env.CINETPAY_SECRET_KEY = 'cinetpay_secret_test';
  });

  afterEach(() => {
    delete process.env.CINETPAY_API_KEY;
    delete process.env.CINETPAY_SITE_ID;
    delete process.env.CINETPAY_SECRET_KEY;
  });

  it('crée un checkout pawaPay (purpose taxi) et rattache la référence à la mission', async () => {
    vi.mocked(createCheckout).mockResolvedValue({
      reference: 'PAY-2026-TAXITX1',
      checkoutUrl: 'https://checkout.pawapay.io/taxi',
      amount: 6_000,
      currency: 'XOF',
      amountXof: 5_000,
      fxRate: 1,
      expiresAt: '2026-12-09T12:00:00Z',
    } as never);
    vi.mocked(pool.query).mockResolvedValue({ rows: [{ id: 'm-1' }], error: null, rowCount: 1 } as never);
    useDbTables(dbAdmin.from, { payments: fakeChain({ data: [], error: null }) });

    const session = await createTaxiMissionPayment({
      missionId: 'm-1',
      amountXof: 5_000,
      market: 'CI',
      clientId: 'client-1',
      description: 'Course taxi — Plateau → Cocody',
      returnPath: '/ci/taxi/paiement',
    });

    expect(createCheckout).toHaveBeenCalledTimes(1);
    expect(vi.mocked(createCheckout)).toHaveBeenCalledWith(
      expect.objectContaining({ purpose: 'taxi', amountXof: 5_000, payerType: 'client' }),
    );
    expect(vi.mocked(pool.query)).toHaveBeenCalledWith(
      'UPDATE missions SET payment_reference = $1 WHERE id = $2',
      ['PAY-2026-TAXITX1', 'm-1'],
    );
    expect(session).toMatchObject({ reference: 'PAY-2026-TAXITX1', missionId: 'm-1' });
  });

  it('rejette un montant invalide', async () => {
    await expect(
      createTaxiMissionPayment({
        missionId: 'm-1',
        amountXof: 0,
        market: 'CI',
        clientId: 'client-1',
        description: 'Course taxi',
        returnPath: '/ci/taxi/paiement',
      }),
    ).rejects.toMatchObject({ code: 'PAYMENT_CREATE_FAILED' });
  });
});

describe('isTaxiMissionPaid', () => {
  it('retourne false quand la mission n est pas marquée payee', async () => {
    vi.mocked(pool.query).mockResolvedValue({ rows: [], error: null } as never);

    await expect(isTaxiMissionPaid('m-1')).resolves.toBe(false);
  });

  it('retourne true quand le paiement pawaPay est reussi', async () => {
    useDbTables(dbAdmin.from, {
      payments: fakeChain({ data: { status: 'succeeded' }, error: null }),
    });
    vi.mocked(pool.query).mockResolvedValue({
      rows: [{ payment_reference: 'PAY-2026-TAXITX1', is_paid: true }],
      error: null,
    } as never);

    await expect(isTaxiMissionPaid('m-1')).resolves.toBe(true);
    expect(vi.mocked(dbAdmin.from)).toHaveBeenCalledWith('payments');
  });
});

describe('expireStaleTaxiPayments (P0.3)', () => {
  it('marque expirés les checkouts taxi ouverts dont le lien est dépassé', async () => {
    const chain = fakeChain({ data: [{ id: 'pay-old' }], error: null });
    useDbTables(dbAdmin.from, { payments: chain });

    const count = await expireStaleTaxiPayments('m-1', new Date('2026-12-21T12:00:00.000Z'));

    expect(chain.update).toHaveBeenCalledWith({
      status: 'expired',
      updated_at: '2026-12-21T12:00:00.000Z',
    });
    expect(chain.eq).toHaveBeenCalledWith('mission_id', 'm-1');
    expect(chain.eq).toHaveBeenCalledWith('purpose', 'taxi');
    expect(chain.lte).toHaveBeenCalledWith('expires_at', '2026-12-21T12:00:00.000Z');
    expect(count).toBe(1);
  });
});

describe('getTaxiMissionPaymentSession', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renvoie null quand aucune référence n’est rattachée', async () => {
    vi.mocked(pool.query).mockResolvedValue({
      rows: [{ payment_reference: null }],
      error: null,
    } as never);

    await expect(getTaxiMissionPaymentSession('m-1')).resolves.toBeNull();
    expect(vi.mocked(dbAdmin.from)).not.toHaveBeenCalled();
  });

  it('renvoie une session de checkout encore valide', async () => {
    useDbTables(dbAdmin.from, {
      payments: fakeChain({
        data: {
          reference: 'PAY-1',
          checkout_url: 'https://checkout.pawapay.io/taxi',
          amount: 6_000,
          currency: 'XOF',
          amount_xof: 5_000,
          fx_rate: 1.2,
          expires_at: '2999-01-01T00:00:00Z',
          status: 'pending',
        },
        error: null,
      }),
    });
    vi.mocked(pool.query).mockResolvedValue({
      rows: [{ payment_reference: 'PAY-1' }],
      error: null,
    } as never);

    await expect(getTaxiMissionPaymentSession('m-1')).resolves.toMatchObject({
      missionId: 'm-1',
      reference: 'PAY-1',
      checkoutUrl: 'https://checkout.pawapay.io/taxi',
      amountXof: 5_000,
    });
  });

  it('ignore une session expirée', async () => {
    useDbTables(dbAdmin.from, {
      payments: fakeChain({
        data: {
          reference: 'PAY-1',
          checkout_url: 'https://checkout.pawapay.io/taxi',
          amount: 5_000,
          currency: 'XOF',
          amount_xof: 5_000,
          fx_rate: 1,
          expires_at: '2000-01-01T00:00:00Z',
          status: 'pending',
        },
        error: null,
      }),
    });
    vi.mocked(pool.query).mockResolvedValue({
      rows: [{ payment_reference: 'PAY-1' }],
      error: null,
    } as never);

    await expect(getTaxiMissionPaymentSession('m-1')).resolves.toBeNull();
  });

  it('ignore un paiement déjà réussi', async () => {
    useDbTables(dbAdmin.from, {
      payments: fakeChain({
        data: {
          reference: 'PAY-1',
          checkout_url: 'https://checkout.pawapay.io/taxi',
          amount: 5_000,
          currency: 'XOF',
          amount_xof: 5_000,
          fx_rate: 1,
          expires_at: '2999-01-01T00:00:00Z',
          status: 'succeeded',
        },
        error: null,
      }),
    });
    vi.mocked(pool.query).mockResolvedValue({
      rows: [{ payment_reference: 'PAY-1' }],
      error: null,
    } as never);

    await expect(getTaxiMissionPaymentSession('m-1')).resolves.toBeNull();
  });
});
