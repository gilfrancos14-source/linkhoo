import { dbAdmin } from '../../config/db';
import { logger } from '../../lib/logger';
import { PaymentServiceError } from '../errors';
import { claimSucceededPayment } from '../service/applyEvent';
import { getCinetpayConfig } from './config';
import { CinetpayClient } from './client';

const OPEN_PAYMENT_STATUSES = ['created', 'pending', 'requires_action'] as const;

interface PaymentRow { reference: string; purpose: string; amount: number | string; currency: string; status: string; fulfilled_at: string | null; }

async function findByReference(reference: string): Promise<PaymentRow | null> {
  const { data, error } = await dbAdmin.from('payments').select('reference, purpose, amount, currency, status, fulfilled_at').eq('reference', reference).maybeSingle();
  if (error) throw error;
  return (data as PaymentRow | null) ?? null;
}

export async function processCinetpayNotify(body: any): Promise<{ handled: boolean; reason?: string }> {
  const reference = String(body?.cpm_trans_id || body?.transaction_id || body?.client_transaction_id || '').trim();
  if (!reference) {
    logger.warn('Notify CinetPay sans transaction_id', { body });
    return { handled: false, reason: 'missing_reference' };
  }

  const config = getCinetpayConfig();
  const client = new CinetpayClient(config);
  const check = await client.checkPayment(reference);
  const status = String(check?.data?.status || '').toUpperCase();

  const payment = await findByReference(reference);
  if (!payment) {
    logger.warn('Notify CinetPay pour paiement inconnu', { reference, status });
    return { handled: false, reason: 'payment_not_found' };
  }

  if (status === 'ACCEPTED') {
    if (!payment.fulfilled_at) {
      const amount = Number(check?.data?.amount ?? payment.amount) || Number(payment.amount) || 0;
      const currency = String(check?.data?.currency || payment.currency || 'XOF').toUpperCase();
      const expectedAmount = Math.trunc(Number(payment.amount));
      const expectedCurrency = String(payment.currency || '').toUpperCase();
      if (Number.isFinite(expectedAmount) && expectedAmount > 0 && Math.trunc(amount) !== expectedAmount) {
        logger.warn('Notify CinetPay: montant incohérent', { reference, amount, expectedAmount });
        return { handled: false, reason: 'amount_mismatch' };
      }
      if (expectedCurrency && currency && currency !== expectedCurrency) {
        logger.warn('Notify CinetPay: devise incohérente', { reference, currency, expectedCurrency });
        return { handled: false, reason: 'currency_mismatch' };
      }
      const providerPaymentId = String(check?.data?.operator_id || reference);
      try {
        await claimSucceededPayment({ reference: payment.reference, purpose: payment.purpose, providerPaymentId, amount: Math.trunc(amount), currency });
      } catch (error) {
        const message = (error as any)?.message || String(error);
        if (!String(message).includes('PAYMENT_NOT_PAYABLE')) throw error;
        await dbAdmin.from('payments').update({ status: 'pending', updated_at: new Date().toISOString() }).eq('reference', reference).eq('status', 'failed');
        await claimSucceededPayment({ reference: payment.reference, purpose: payment.purpose, providerPaymentId, amount: Math.trunc(amount), currency });
      }
    }
    const { error } = await dbAdmin.from('payments').update({
      status: 'succeeded', pawapay_status: status, pawapay_deposit_id: String(check?.data?.operator_id || reference),
      paid_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    }).eq('reference', reference);
    if (error) throw new PaymentServiceError('PAYMENT_UPDATE_FAILED', error.message, 500, { reference });
    logger.info('Paiement CinetPay confirmé', { reference, status });
    return { handled: true };
  }

  if (status === 'REFUSED' || status === 'CANCELLED' || status === 'FAILED') {
    const mapped = status === 'CANCELLED' ? 'canceled' : 'failed';
    await dbAdmin.from('payments').update({ status: mapped, pawapay_status: status, updated_at: new Date().toISOString() })
      .eq('reference', reference).in('status', [...OPEN_PAYMENT_STATUSES]);
    logger.info('Paiement CinetPay échoué/refusé', { reference, status });
    return { handled: true };
  }

  // PENDING / unknown
  await dbAdmin.from('payments').update({ status: 'pending', pawapay_status: status || 'PENDING', updated_at: new Date().toISOString() })
    .eq('reference', reference).in('status', [...OPEN_PAYMENT_STATUSES]);
  return { handled: true };
}
