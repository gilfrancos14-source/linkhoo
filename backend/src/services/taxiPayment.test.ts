import { beforeEach, describe, expect, it, vi } from 'vitest';
import { supabaseAdmin } from '../config/supabase';
import { pool } from '../db/pool';
import { createCheckout } from '../payments/service/checkout';
import { createTaxiMissionPayment, isTaxiMissionPaid } from './taxiPayment';
import { fakeChain, useSupabaseTables } from '../testHelpers/supertestApp';

vi.mock('../config/supabase', async () => {
  const helper = await import('../testHelpers/supertestApp');
  return helper.createSupabaseMock();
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
    useSupabaseTables(supabaseAdmin.from, {
      payments: fakeChain({ data: { status: 'succeeded' }, error: null }),
    });
    vi.mocked(pool.query).mockResolvedValue({
      rows: [{ payment_reference: 'PAY-2026-TAXITX1', is_paid: true }],
      error: null,
    } as never);

    await expect(isTaxiMissionPaid('m-1')).resolves.toBe(true);
    expect(vi.mocked(supabaseAdmin.from)).toHaveBeenCalledWith('payments');
  });
});
