import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dbAdmin } from '../config/db';
import { fakeChain, useDbTables } from '../testHelpers/supertestApp';
import { getPaymentPolicy } from './policies';

vi.mock('../config/db', async () => {
  const helper = await import('../testHelpers/supertestApp');
  return helper.createDbMock();
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe('getPaymentPolicy', () => {
  it('retombe sur une politique sûre quand le marché n’a pas de ligne', async () => {
    useDbTables(dbAdmin.from, {
      payment_policies: fakeChain({ data: null, error: null }),
    });

    await expect(getPaymentPolicy('CI')).resolves.toEqual({
      market: 'CI',
      onlinePaymentEnabled: false,
      depositPercent: 100,
      commissionPercent: 0,
      payoutDelayHours: 24,
    });
  });

  it('lit la politique du marché et normalise les numériques', async () => {
    useDbTables(dbAdmin.from, {
      payment_policies: fakeChain({
        data: {
          market: 'CM',
          online_payment_enabled: true,
          deposit_percent: '100',
          commission_percent: '0',
          payout_delay_hours: '48',
        },
        error: null,
      }),
    });

    await expect(getPaymentPolicy('CM')).resolves.toEqual({
      market: 'CM',
      onlinePaymentEnabled: true,
      depositPercent: 100,
      commissionPercent: 0,
      payoutDelayHours: 48,
    });
  });

  it('propage l’erreur de lecture', async () => {
    useDbTables(dbAdmin.from, {
      payment_policies: fakeChain({ data: null, error: { message: 'boom' } }),
    });

    await expect(getPaymentPolicy('CI')).rejects.toMatchObject({ message: 'boom' });
  });
});
