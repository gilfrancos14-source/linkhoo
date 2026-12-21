import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dbAdmin } from '../../config/db';
import {
  fakeChain,
  useDbTables,
} from '../../testHelpers/supertestApp';
import {
  claimSucceededPayment,
  OPEN_PAYMENT_STATUSES,
  setPaymentStatusIfOpen,
} from './applyEvent';
import { requestTaxiMissionRefund } from '../../services/taxiRefund';

const { mockPoolQuery } = vi.hoisted(() => ({
  mockPoolQuery: vi.fn(),
}));

vi.mock('../../db/pool', () => ({
  pool: { query: mockPoolQuery },
  getPool: () => ({ query: mockPoolQuery }),
}));

vi.mock('../../config/db', async () => {
  const helper = await import('../../testHelpers/supertestApp');
  return helper.createDbMock();
});

vi.mock('../../services/taxiRefund', () => ({
  requestTaxiMissionRefund: vi.fn(),
}));

const PAYMENT = {
  reference: 'PAY-2026-ABC123',
  purpose: 'premium',
  amount: 5_000,
  currency: 'XOF',
  status: 'pending',
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('claimSucceededPayment', () => {
  it('active un premium via la RPC atomique', async () => {
    useDbTables(dbAdmin.from, {
      payments: fakeChain({ data: { metadata: { premium_days: 30 } }, error: null }),
    });
    vi.mocked(dbAdmin.rpc).mockResolvedValue({ data: [], error: null } as never);

    await claimSucceededPayment({
      reference: PAYMENT.reference,
      purpose: 'premium',
      providerPaymentId: 'dep_1',
      amount: PAYMENT.amount,
      currency: PAYMENT.currency,
    });

    expect(dbAdmin.rpc).toHaveBeenCalledWith('payment_claim_premium', {
      p_reference: PAYMENT.reference,
      p_provider_payment_id: 'dep_1',
      p_amount: 5_000,
      p_currency: 'XOF',
      p_days: 30,
    });
  });

  it('marque la réservation payée via payment_claim_booking', async () => {
    useDbTables(dbAdmin.from, {});
    vi.mocked(dbAdmin.rpc).mockResolvedValue({ data: [], error: null } as never);

    await claimSucceededPayment({
      reference: PAYMENT.reference,
      purpose: 'booking',
      providerPaymentId: 'dep_booking',
      amount: PAYMENT.amount,
      currency: PAYMENT.currency,
    });

    expect(dbAdmin.rpc).toHaveBeenCalledWith('payment_claim_booking', {
      p_reference: PAYMENT.reference,
      p_provider_payment_id: 'dep_booking',
      p_amount: 5_000,
      p_currency: 'XOF',
    });
  });

  it('utilise le claim générique pour un autre produit', async () => {
    useDbTables(dbAdmin.from, {});
    vi.mocked(dbAdmin.rpc).mockResolvedValue({ data: [], error: null } as never);

    await claimSucceededPayment({
      reference: PAYMENT.reference,
      purpose: 'boost',
      providerPaymentId: 'dep_2',
      amount: PAYMENT.amount,
      currency: PAYMENT.currency,
    });

    expect(dbAdmin.rpc).toHaveBeenCalledWith('payment_claim_succeeded', {
      p_reference: PAYMENT.reference,
      p_provider_payment_id: 'dep_2',
      p_amount: 5_000,
      p_currency: 'XOF',
    });
  });

  it('clôt et marque payée la mission taxi via le claim générique', async () => {
    useDbTables(dbAdmin.from, {
      payments: fakeChain({ data: { metadata: { mission_id: 'm-1' } }, error: null }),
    });
    vi.mocked(dbAdmin.rpc).mockResolvedValue({ data: [], error: null } as never);
    mockPoolQuery.mockImplementation(async (text: string) => {
      if (text.includes('FROM missions') && text.includes('WHERE id = $1')) {
        return {
          rows: [
            {
              id: 'm-1',
              status: 'accepted',
              is_paid: false,
              price: 5000,
              driver_id: null,
              client_id: null,
            },
          ],
          rowCount: 1,
        } as never;
      }
      if (text.includes('SET is_paid = true')) {
        return {
          rows: [{ id: 'm-1', driver_id: null, client_id: null, price: 5000 }],
          rowCount: 1,
        } as never;
      }
      return { rows: [], rowCount: 0 } as never;
    });

    await claimSucceededPayment({
      reference: 'PAY-2026-TAXITX1',
      purpose: 'taxi',
      providerPaymentId: 'dep_taxi',
      amount: 5_000,
      currency: 'XOF',
    });

    expect(dbAdmin.rpc).toHaveBeenCalledWith('payment_claim_succeeded', {
      p_reference: 'PAY-2026-TAXITX1',
      p_provider_payment_id: 'dep_taxi',
      p_amount: 5_000,
      p_currency: 'XOF',
    });
    expect(mockPoolQuery).toHaveBeenCalledWith(
      expect.stringContaining('SET is_paid = true'),
      ['PAY-2026-TAXITX1', 'm-1'],
    );
    expect(requestTaxiMissionRefund).not.toHaveBeenCalled();
  });

  it('ne marque pas payée une mission annulée et déclenche son remboursement', async () => {
    useDbTables(dbAdmin.from, {
      payments: fakeChain({
        data: { metadata: { mission_id: 'm-1' }, mission_id: 'm-1' },
        error: null,
      }),
    });
    vi.mocked(dbAdmin.rpc).mockResolvedValue({ data: [], error: null } as never);
    vi.mocked(requestTaxiMissionRefund).mockResolvedValue({
      requested: true,
      status: 'processing',
      refundId: 'refund-1',
    });
    mockPoolQuery.mockImplementation(async (text: string) => {
      if (text.includes('FROM missions') && text.includes('WHERE id = $1')) {
        return {
          rows: [
            {
              id: 'm-1',
              status: 'cancelled',
              is_paid: false,
              price: 5000,
              driver_id: 'd-1',
              client_id: null,
            },
          ],
          rowCount: 1,
        } as never;
      }
      return { rows: [], rowCount: 0 } as never;
    });

    await claimSucceededPayment({
      reference: 'PAY-2026-TAXITX2',
      purpose: 'taxi',
      providerPaymentId: 'dep_taxi',
      amount: 5_000,
      currency: 'XOF',
    });

    expect(requestTaxiMissionRefund).toHaveBeenCalledWith(
      'm-1',
      expect.objectContaining({
        reason: 'platform_cancellation',
        requestedBy: 'system:payment_webhook',
      }),
    );
    expect(
      mockPoolQuery.mock.calls.some(
        ([sql]) => typeof sql === 'string' && sql.includes('SET is_paid = true'),
      ),
    ).toBe(false);
    expect(
      mockPoolQuery.mock.calls.some(
        ([sql]) => typeof sql === 'string' && sql.includes('driver_credited_at'),
      ),
    ).toBe(false);
  });

  it('classe un paiement tardif sur mission expirée en auto_expiry', async () => {
    useDbTables(dbAdmin.from, {
      payments: fakeChain({
        data: { metadata: { mission_id: 'm-1' }, mission_id: 'm-1' },
        error: null,
      }),
    });
    vi.mocked(dbAdmin.rpc).mockResolvedValue({ data: [], error: null } as never);
    vi.mocked(requestTaxiMissionRefund).mockResolvedValue({
      requested: true,
      status: 'processing',
      refundId: 'refund-1',
    });
    mockPoolQuery.mockImplementation(async (text: string) => {
      if (text.includes('FROM missions')) {
        return {
          rows: [
            {
              id: 'm-1',
              status: 'cancelled',
              cancelled_reason: 'expired',
              is_paid: false,
              price: 5000,
              driver_id: null,
              client_id: null,
            },
          ],
          rowCount: 1,
        } as never;
      }
      return { rows: [], rowCount: 0 } as never;
    });

    await claimSucceededPayment({
      reference: 'PAY-2026-TAXITX3',
      purpose: 'taxi',
      providerPaymentId: 'dep_taxi',
      amount: 5_000,
      currency: 'XOF',
    });

    expect(requestTaxiMissionRefund).toHaveBeenCalledWith(
      'm-1',
      expect.objectContaining({
        reason: 'auto_expiry',
        requestedBy: 'system:payment_webhook',
      }),
    );
  });

  it('rembourse si la mission est annulée entre la lecture et le paiement', async () => {
    useDbTables(dbAdmin.from, {
      payments: fakeChain({
        data: { metadata: { mission_id: 'm-1' }, mission_id: 'm-1' },
        error: null,
      }),
    });
    vi.mocked(dbAdmin.rpc).mockResolvedValue({ data: [], error: null } as never);
    vi.mocked(requestTaxiMissionRefund).mockResolvedValue({
      requested: true,
      status: 'processing',
      refundId: 'refund-1',
    });
    let missionSelects = 0;
    mockPoolQuery.mockImplementation(async (text: string) => {
      if (text.includes('FROM missions') && text.includes('LIMIT 1')) {
        missionSelects += 1;
        if (missionSelects === 1) {
          return {
            rows: [
              {
                id: 'm-1',
                status: 'accepted',
                is_paid: false,
                price: 5000,
                driver_id: null,
                client_id: null,
              },
            ],
            rowCount: 1,
          } as never;
        }
        return {
          rows: [
            {
              id: 'm-1',
              status: 'cancelled',
              cancelled_reason: 'client_cancelled',
              is_paid: false,
              price: 5000,
              driver_id: null,
              client_id: null,
            },
          ],
          rowCount: 1,
        } as never;
      }
      if (text.includes('SET is_paid = true')) {
        return { rows: [], rowCount: 0 } as never;
      }
      return { rows: [], rowCount: 0 } as never;
    });

    await claimSucceededPayment({
      reference: 'PAY-2026-TAXITX4',
      purpose: 'taxi',
      providerPaymentId: 'dep_taxi',
      amount: 5_000,
      currency: 'XOF',
    });

    expect(requestTaxiMissionRefund).toHaveBeenCalledWith(
      'm-1',
      expect.objectContaining({ reason: 'platform_cancellation' }),
    );
  });

  it('crédite une seule fois le chauffeur pour un paiement tardif après complétion', async () => {
    useDbTables(dbAdmin.from, {
      payments: fakeChain({
        data: { metadata: { mission_id: 'm-1' }, mission_id: 'm-1' },
        error: null,
      }),
    });
    vi.mocked(dbAdmin.rpc).mockResolvedValue({ data: [], error: null } as never);
    mockPoolQuery.mockImplementation(async (text: string) => {
      if (text.includes('FROM missions') && text.includes('LIMIT 1')) {
        return {
          rows: [
            {
              id: 'm-1',
              status: 'completed',
              is_paid: false,
              price: 5000,
              driver_id: 'd-1',
              client_id: null,
            },
          ],
          rowCount: 1,
        } as never;
      }
      if (text.includes('SET is_paid = true')) {
        return {
          rows: [
            {
              id: 'm-1',
              status: 'completed',
              driver_id: 'd-1',
              client_id: null,
              price: 5000,
              pickup_address: 'Plateau',
              destination_address: 'Cocody',
            },
          ],
          rowCount: 1,
        } as never;
      }
      if (text.includes('SET driver_credited_at = now()')) {
        return {
          rows: [{ driver_id: 'd-1', price: 5000 }],
          rowCount: 1,
        } as never;
      }
      if (text.includes('UPDATE drivers') && text.includes('balance')) {
        return { rows: [], rowCount: 1 } as never;
      }
      return { rows: [], rowCount: 0 } as never;
    });

    await claimSucceededPayment({
      reference: 'PAY-2026-TAXITX5',
      purpose: 'taxi',
      providerPaymentId: 'dep_taxi',
      amount: 5_000,
      currency: 'XOF',
    });

    expect(requestTaxiMissionRefund).not.toHaveBeenCalled();
    expect(mockPoolQuery).toHaveBeenCalledWith(
      expect.stringContaining('SET driver_credited_at = now()'),
      ['m-1'],
    );
    expect(mockPoolQuery).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE drivers'),
      [4250, 'd-1'],
    );
  });

  it('propage une erreur RPC pour déclencher un rejeu pawaPay', async () => {
    useDbTables(dbAdmin.from, {});
    vi.mocked(dbAdmin.rpc).mockResolvedValue({
      data: null,
      error: { message: 'PAYMENT_AMOUNT_MISMATCH' },
    } as never);

    await expect(
      claimSucceededPayment({
        reference: PAYMENT.reference,
        purpose: 'premium',
        providerPaymentId: 'dep_3',
        amount: 100,
        currency: 'XOF',
      }),
    ).rejects.toMatchObject({ message: 'PAYMENT_AMOUNT_MISMATCH' });
  });
});

describe('setPaymentStatusIfOpen', () => {
  it('ne met à jour que les statuts encore ouverts', async () => {
    const update = fakeChain({ data: null, error: null });
    useDbTables(dbAdmin.from, { payments: update });

    await setPaymentStatusIfOpen(PAYMENT.reference, 'canceled');

    expect(update.update).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'canceled' }),
    );
    expect(update.in).toHaveBeenCalledWith('status', [...OPEN_PAYMENT_STATUSES]);
    expect(OPEN_PAYMENT_STATUSES).toEqual(['created', 'pending', 'requires_action']);
  });
});
