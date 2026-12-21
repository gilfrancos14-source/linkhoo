import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dbAdmin } from '../config/db';
import { fakeChain, useDbTables } from '../testHelpers/supertestApp';
import { createCinetpayCheckout } from '../payments/cinetpay/checkouts';
import { createPawapayCheckout } from '../payments/pawapay/checkouts';
import { createCheckout, type CreateCheckoutInput } from '../payments/service/checkout';

vi.mock('../config/db', async () => {
  const helper = await import('../testHelpers/supertestApp');
  return helper.createDbMock();
});

vi.mock('../payments/cinetpay/checkouts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../payments/cinetpay/checkouts')>();
  return { ...actual, createCinetpayCheckout: vi.fn() };
});

vi.mock('../payments/pawapay/checkouts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../payments/pawapay/checkouts')>();
  return { ...actual, createPawapayCheckout: vi.fn() };
});

const PAYMENT_ENV: Record<string, string> = {
  PAYMENTS_PROVIDER: 'cinetpay',
  CINETPAY_API_KEY: 'cinetpay_api_key_test',
  CINETPAY_SITE_ID: 'cinetpay_site_test',
  CINETPAY_SECRET_KEY: 'cinetpay_secret_test',
  CINETPAY_ENV: 'sandbox',
  PAWAPAY_API_KEY: 'pawapay_api_key_test',
  PAWAPAY_MERCHANT_ID: 'pawapay_merchant_test',
  PAWAPAY_ENV: 'sandbox',
  APP_PUBLIC_URL: 'https://app.linkhoo.test',
};

const REUSABLE = {
  reference: 'PAY-2026-TAXIREUSE1234',
  checkout_url: 'https://checkout.cinetpay.com/taxi-reuse',
  amount: 5_000,
  currency: 'XOF',
  amount_xof: 5_000,
  fx_rate: 1,
  expires_at: '2099-01-01T00:00:00.000Z',
};

function setEnv(overrides: Record<string, string | undefined> = {}): void {
  for (const [key, value] of Object.entries({ ...PAYMENT_ENV, ...overrides })) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

function input(overrides: Partial<CreateCheckoutInput> = {}): CreateCheckoutInput {
  return {
    purpose: 'taxi',
    market: 'CI',
    amountXof: 5_000,
    payerType: 'client',
    clientId: 'client-1',
    missionId: 'm-1',
    description: 'Course taxi — Plateau → Cocody',
    returnPath: '/ci/taxi/paiement',
    metadata: { mission_id: 'm-1' },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  setEnv();
  vi.mocked(createCinetpayCheckout).mockImplementation(async (checkoutInput) => ({
    reference: checkoutInput.reference,
    checkoutUrl: 'https://checkout.cinetpay.com/pay-taxi',
    redirectUrl: 'https://checkout.cinetpay.com/pay-taxi',
    checkoutId: 'cinetpay-token-taxi',
    amount: checkoutInput.amountXof,
    currency: 'XOF',
    amountXof: checkoutInput.amountXof,
    fxRate: 1,
    expiresAt: '2026-12-21T12:00:00.000Z',
  }));
});

afterEach(() => {
  for (const key of Object.keys(PAYMENT_ENV)) delete process.env[key];
});

describe('P0.3 — unicité et expiration des checkouts taxi', () => {
  it('réutilise le checkout taxi existant filtré par mission_id', async () => {
    const chain = fakeChain({ data: REUSABLE, error: null });
    useDbTables(dbAdmin.from, { payments: chain });

    const session = await createCheckout(input({ reusePendingPayment: true }));

    expect(chain.eq).toHaveBeenCalledWith('mission_id', 'm-1');
    expect(chain.eq).not.toHaveBeenCalledWith('gerant_clerk_user_id', expect.anything());
    expect(chain.eq).not.toHaveBeenCalledWith('reservation_id', expect.anything());
    expect(session.reference).toBe(REUSABLE.reference);
    expect(createCinetpayCheckout).not.toHaveBeenCalled();
    expect(createPawapayCheckout).not.toHaveBeenCalled();
  });

  it('persiste mission_id à l’insertion du paiement taxi', async () => {
    const insert = fakeChain({ data: { id: 'pay-taxi-1' }, error: null });
    const update = fakeChain({ data: null, error: null });
    useDbTables(dbAdmin.from, { payments: [insert, update] });

    await createCheckout(input());

    expect(insert.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        purpose: 'taxi',
        mission_id: 'm-1',
        client_id: 'client-1',
        amount_xof: 5_000,
        metadata: expect.objectContaining({ mission_id: 'm-1' }),
      }),
    );
  });

  it('en cas de course (23505), renvoie le gagnant au lieu de créer un second lien', async () => {
    useDbTables(dbAdmin.from, {
      payments: [
        fakeChain({ data: null, error: null }),
        fakeChain({
          data: null,
          error: { code: '23505', message: 'duplicate key value violates unique constraint' },
        }),
        fakeChain({ data: REUSABLE, error: null }),
      ],
    });

    const session = await createCheckout(input({ reusePendingPayment: true }));

    expect(session.reference).toBe(REUSABLE.reference);
    expect(createCinetpayCheckout).not.toHaveBeenCalled();
  });
});
