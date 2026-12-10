import { describe, it, expect, vi, beforeEach } from 'vitest';
import { processPawapayWebhook } from './webhooks';
import { fakeChain } from '../../testHelpers/supertestApp';

const { mockPoolQuery, mockFrom } = vi.hoisted(() => ({
  mockPoolQuery: vi.fn(),
  mockFrom: vi.fn(),
}));

vi.mock('../../config/supabase', () => ({ supabaseAdmin: { from: mockFrom } }));
vi.mock('../../db/pool', () => ({ pool: { query: mockPoolQuery } }));
vi.mock('../../lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

describe('pawaPay payout webhook', () => {
  beforeEach(() => {
    mockPoolQuery.mockReset();
    mockFrom.mockReset();
    mockPoolQuery.mockResolvedValue({ rowCount: 1, rows: [{ id: 'dp-1' }] });
  });

  it('met aussi à jour le retrait chauffeur dans driver_payouts', async () => {
    mockFrom.mockReturnValue(fakeChain({ data: [{ id: 'pp-1' }], error: null }));

    const result = await processPawapayWebhook({
      payoutId: 'payout-1',
      status: 'COMPLETED',
      amount: '5000',
      currency: 'XOF',
      recipient: { type: 'MMO', accountDetails: { phoneNumber: '2250700000000', provider: 'ORANGE_CIV' } },
      created: new Date().toISOString(),
    });

    expect(result.handled).toBe(true);
    const call = mockPoolQuery.mock.calls.find((c: any[]) => String(c[0]).includes('driver_payouts'));
    expect(call).toBeDefined();
    expect(call![1]).toEqual(['payout-1', 'paid', null, null]);
  });

  it('ne rétrograde pas un retrait déjà payé', async () => {
    mockFrom.mockReturnValue(fakeChain({ data: [{ id: 'pp-2' }], error: null }));
    await processPawapayWebhook({
      payoutId: 'payout-2',
      status: 'FAILED',
      amount: '5000',
      currency: 'XOF',
      failureReason: { failureCode: 'X', failureMessage: 'refusé' },
      recipient: { type: 'MMO', accountDetails: { phoneNumber: '2250700000000', provider: 'ORANGE_CIV' } },
      created: new Date().toISOString(),
    });
    const call = mockPoolQuery.mock.calls.find((c: any[]) => String(c[0]).includes('driver_payouts'));
    expect(call![0]).toContain("status <> 'paid'");
  });
});
