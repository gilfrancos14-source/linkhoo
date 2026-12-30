import { describe, expect, it } from 'vitest';
import {
  createAdminRefund,
  type AdminRefundReason,
} from '../payments/service/refundAdmin';
import { PaymentServiceError } from '../payments/errors';

async function expectPaymentError(
  promise: Promise<unknown>,
  code: string,
  status: number,
): Promise<void> {
  await expect(promise).rejects.toBeInstanceOf(PaymentServiceError);
  await promise.catch((error: PaymentServiceError) => {
    expect(error.code).toBe(code);
    expect(error.status).toBe(status);
  });
}

describe('createAdminRefund — gardes de validation (sans base)', () => {
  it('refuse un motif non autorisé depuis le back-office', async () => {
    await expectPaymentError(
      createAdminRefund(
        { paymentId: 'pay-1', reason: 'client_cancellation' as AdminRefundReason },
        'admin-1',
      ),
      'REFUND_REASON_INVALID',
      400,
    );
  });

  it('exige exactement un identifiant cible', async () => {
    await expectPaymentError(
      createAdminRefund({ reason: 'dispute' }, 'admin-1'),
      'REFUND_TARGET_INVALID',
      400,
    );
    await expectPaymentError(
      createAdminRefund(
        { paymentId: 'pay-1', reservationId: 'res-1', reason: 'goodwill' },
        'admin-1',
      ),
      'REFUND_TARGET_INVALID',
      400,
    );
    await expectPaymentError(
      createAdminRefund(
        { reservationId: 'res-1', missionId: 'mis-1', reason: 'other' },
        'admin-1',
      ),
      'REFUND_TARGET_INVALID',
      400,
    );
  });

  it('refuse un montant nul, négatif ou non entier', async () => {
    for (const amount of [0, -100, 10.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expectPaymentError(
        createAdminRefund({ paymentId: 'pay-1', amount, reason: 'dispute' }, 'admin-1'),
        'REFUND_AMOUNT_INVALID',
        400,
      );
    }
  });
});
