import { describe, it, expect, vi } from 'vitest';
import {
  hasValidDriverPayoutDestination,
  missingDriverPayoutFields,
  requestDriverWithdrawal,
  type DriverPayoutSettings,
} from './driverPayouts';

const { mockPoolQuery, mockConnect } = vi.hoisted(() => ({
  mockPoolQuery: vi.fn(),
  mockConnect: vi.fn(),
}));

vi.mock('../db/pool', () => ({
  pool: { query: mockPoolQuery },
  getPool: () => ({ connect: mockConnect }),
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

const settings = (overrides: Partial<DriverPayoutSettings> = {}): DriverPayoutSettings => ({
  driver_id: 'driver-1',
  market: 'CI',
  payout_method: 'mobile_money',
  payout_phone: '+2250700000000',
  payout_provider: 'ORANGE_CIV',
  payout_holder_name: 'Chauffeur Test',
  payout_verified_at: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

describe('driverPayouts verification gate', () => {
  it('rejects a destination that was not verified by the back office', () => {
    expect(hasValidDriverPayoutDestination(settings({ payout_verified_at: null }))).toBe(false);
    expect(missingDriverPayoutFields(settings({ payout_verified_at: null }))).toContain('verification');
    expect(hasValidDriverPayoutDestination(settings())).toBe(true);
  });

  it('does not create a payout before verification', async () => {
    mockPoolQuery.mockReset();
    mockPoolQuery.mockResolvedValueOnce({ rows: [settings({ payout_verified_at: null })] });
    await expect(requestDriverWithdrawal('driver-1')).rejects.toMatchObject({
      code: 'PAYOUT_DETAILS_INCOMPLETE',
      status: 400,
    });
    expect(mockConnect).not.toHaveBeenCalled();
  });

  it('map a concurrent withdrawal (23505) to a clean 409, not a 500', async () => {
    mockPoolQuery.mockReset();
    mockConnect.mockReset();
    mockPoolQuery.mockResolvedValueOnce({
      rows: [
        settings({
          market: 'CG',
          payout_provider: 'AIRTEL_COG',
          payout_phone: '+242061234567',
        }),
      ],
    });

    const client: any = {
      query: vi.fn()
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [{ balance: 10000, market: 'CI' }] }) // driver balance
        .mockResolvedValueOnce({ rows: [] }) // existing payouts
        .mockResolvedValueOnce({ rows: [] }) // active withdrawal
        .mockRejectedValueOnce({ code: '23505', message: 'duplicate' }) // INSERT
        .mockResolvedValueOnce({ rows: [] }), // ROLLBACK
      release: vi.fn(),
    };
    mockConnect.mockResolvedValueOnce(client);

    await expect(requestDriverWithdrawal('driver-1', 5000)).rejects.toMatchObject({
      code: 'PAYOUT_WITHDRAWAL_PENDING',
      status: 409,
    });
    expect(client.query).toHaveBeenCalledWith('ROLLBACK');
    expect(client.query).not.toHaveBeenCalledWith('COMMIT');
    expect(client.release).toHaveBeenCalled();
  });
});
