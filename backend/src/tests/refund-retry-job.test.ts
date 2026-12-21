import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dbAdmin } from '../config/db';
import { fakeChain, useDbTables } from '../testHelpers/supertestApp';
import { requestReservationRefund } from '../payments/service/refund';
import { requestTaxiMissionRefund } from '../services/taxiRefund';
import { logAdminAction } from '../utils/adminAudit';
import { retryDelayMs, retryFailedRefunds } from '../payments/jobs/retryFailedRefunds';

vi.mock('../config/db', async () => {
  const helper = await import('../testHelpers/supertestApp');
  return helper.createDbMock();
});

vi.mock('../payments/service/refund', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../payments/service/refund')>();
  return { ...actual, requestReservationRefund: vi.fn() };
});

vi.mock('../services/taxiRefund', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/taxiRefund')>();
  return { ...actual, requestTaxiMissionRefund: vi.fn() };
});

vi.mock('../utils/adminAudit', () => ({ logAdminAction: vi.fn() }));

const NOW = new Date('2026-12-21T12:00:00.000Z');

function refundRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'refund-1',
    payment_id: 'pay-1',
    reservation_id: 'resa-1',
    mission_id: null,
    reason: 'client_cancellation',
    reason_details: 'Annulation par le client',
    status: 'failed',
    attempts: 0,
    next_retry_at: null,
    policy_snapshot: { source: 'payment_policies' },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('retryFailedRefunds (P0.5)', () => {
  it('relance un remboursement failed de réservation et incrémente attempts', async () => {
    const superseded = fakeChain({ data: null, error: null });
    const selectChain = fakeChain({ data: [refundRow()], error: null });
    useDbTables(dbAdmin.from, {
      payment_refunds: [selectChain, superseded],
    });
    vi.mocked(requestReservationRefund).mockResolvedValue({
      requested: true,
      status: 'processing',
      refundId: 'refund-new',
    });

    const result = await retryFailedRefunds(NOW);

    expect(selectChain.in).toHaveBeenCalledWith('status', ['failed', 'manual_required']);
    expect(requestReservationRefund).toHaveBeenCalledWith(
      expect.objectContaining({
        reservationId: 'resa-1',
        reason: 'client_cancellation',
        requestedBy: 'job:retry_failed_refunds',
      }),
    );
    expect(superseded.update).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'canceled',
        provider_status: 'superseded_by_retry',
        attempts: 1,
      }),
    );
    expect(result).toMatchObject({ checked: 1, retried: 1, failed: 0, escalated: 0 });
  });

  it('relance un remboursement failed taxi via la mission', async () => {
    const superseded = fakeChain({ data: null, error: null });
    useDbTables(dbAdmin.from, {
      payment_refunds: [
        fakeChain({
          data: [
            refundRow({
              payment_id: 'pay-taxi-1',
              reservation_id: null,
              mission_id: 'm-1',
              reason: 'platform_cancellation',
            }),
          ],
          error: null,
        }),
        superseded,
      ],
    });
    vi.mocked(requestTaxiMissionRefund).mockResolvedValue({
      requested: true,
      status: 'processing',
      refundId: 'refund-taxi-new',
    });

    await retryFailedRefunds(NOW);

    expect(requestTaxiMissionRefund).toHaveBeenCalledWith(
      'm-1',
      expect.objectContaining({
        reason: 'platform_cancellation',
        requestedBy: 'job:retry_failed_refunds',
      }),
    );
    expect(requestReservationRefund).not.toHaveBeenCalled();
  });

  it('ne retente jamais un remboursement succeeded', async () => {
    const selectChain = fakeChain({
      data: [refundRow({ status: 'succeeded' })],
      error: null,
    });
    useDbTables(dbAdmin.from, { payment_refunds: selectChain });

    const result = await retryFailedRefunds(NOW);

    expect(selectChain.in).toHaveBeenCalledWith('status', ['failed', 'manual_required']);
    expect(requestReservationRefund).not.toHaveBeenCalled();
    expect(requestTaxiMissionRefund).not.toHaveBeenCalled();
    expect(selectChain.update).not.toHaveBeenCalled();
    expect(result).toMatchObject({ retried: 0 });
  });

  it('respecte next_retry_at : ignore une ligne dont l’échéance est future', async () => {
    const selectChain = fakeChain({
      data: [
        refundRow({
          next_retry_at: new Date(NOW.getTime() + 5 * 60 * 1000).toISOString(),
        }),
      ],
      error: null,
    });
    useDbTables(dbAdmin.from, { payment_refunds: selectChain });

    const result = await retryFailedRefunds(NOW);

    expect(selectChain.or).toHaveBeenCalledWith(
      `next_retry_at.is.null,next_retry_at.lte.${NOW.toISOString()}`,
    );
    expect(requestReservationRefund).not.toHaveBeenCalled();
    expect(result).toMatchObject({ checked: 1, retried: 0 });
  });

  it('libère un remboursement manual_required avant de le relancer', async () => {
    const superseded = fakeChain({ data: null, error: null });
    useDbTables(dbAdmin.from, {
      payment_refunds: [
        fakeChain({ data: [refundRow({ status: 'manual_required' })], error: null }),
        superseded,
      ],
    });
    vi.mocked(dbAdmin.rpc).mockResolvedValue({ data: null, error: null } as never);
    vi.mocked(requestReservationRefund).mockResolvedValue({
      requested: true,
      status: 'processing',
      refundId: 'refund-new',
    });

    await retryFailedRefunds(NOW);

    expect(dbAdmin.rpc).toHaveBeenCalledWith('payment_cancel_refund', {
      p_refund_id: 'refund-1',
    });
    expect(requestReservationRefund).toHaveBeenCalledTimes(1);
  });

  it('planifie un backoff après un échec technique', async () => {
    const update = fakeChain({ data: null, error: null });
    useDbTables(dbAdmin.from, {
      payment_refunds: [
        fakeChain({ data: [refundRow({ attempts: 1 })], error: null }),
        update,
      ],
    });
    vi.mocked(requestReservationRefund).mockRejectedValue(new Error('provider timeout'));

    const result = await retryFailedRefunds(NOW);

    expect(update.update).toHaveBeenCalledWith(
      expect.objectContaining({
        attempts: 2,
        next_retry_at: new Date(NOW.getTime() + retryDelayMs(2)).toISOString(),
      }),
    );
    expect(retryDelayMs(1)).toBe(10 * 60 * 1000);
    expect(retryDelayMs(2)).toBe(30 * 60 * 1000);
    expect(retryDelayMs(3)).toBe(2 * 60 * 60 * 1000);
    expect(retryDelayMs(4)).toBe(6 * 60 * 60 * 1000);
    expect(result).toMatchObject({ failed: 1, escalated: 0 });
  });

  it('bascule en manual_required et alerte après 5 tentatives', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const superseded = fakeChain({ data: null, error: null });
    const updateNew = fakeChain({ data: null, error: null });
    useDbTables(dbAdmin.from, {
      payment_refunds: [
        fakeChain({ data: [refundRow({ attempts: 4 })], error: null }),
        superseded,
        updateNew,
      ],
    });
    vi.mocked(requestReservationRefund).mockResolvedValue({
      requested: true,
      status: 'failed',
      refundId: 'refund-new',
      reason: 'provider_refused',
    });

    const result = await retryFailedRefunds(NOW);

    expect(superseded.update).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'canceled', provider_status: 'superseded_by_retry' }),
    );
    expect(updateNew.update).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'manual_required',
        provider_status: 'retry_exhausted',
        attempts: 5,
        next_retry_at: null,
      }),
    );
    expect(logAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({ action: expect.stringContaining('refund.retry_exhausted') }),
    );
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('ALERTE'), expect.anything());
    expect(result).toMatchObject({ retried: 1, escalated: 1 });
    spy.mockRestore();
  });
});
