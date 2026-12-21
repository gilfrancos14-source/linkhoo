/**
 * Traitement des notifications CinetPay.
 *
 * Le webhook POST est purement un déclencheur : on reconfirme TOUJOURS l'état
 * réel via `POST /v2/payment/check` avant d'activer ou de clore un paiement.
 * Toutes les transitions sont idempotentes et ne rétrogradent jamais un
 * paiement réussi. Les erreurs techniques remontent au routeur (500/502) pour
 * que CinetPay rejoue la notification.
 */

import { dbAdmin } from '../../config/db';
import { logger } from '../../lib/logger';
import { PaymentServiceError } from '../errors';
import { claimSucceededPayment, OPEN_PAYMENT_STATUSES } from '../service/applyEvent';
import { resolveCinetpayConfig } from './config';
import { CinetpayClient } from './client';
import { mapCinetpayStatus, normalizeCinetpayStatus } from './mapping';

interface PaymentRow {
  id: string;
  reference: string;
  purpose: string;
  provider: string;
  amount: number | string;
  currency: string;
  status: string;
  fulfilled_at: string | null;
}

async function findByReference(reference: string): Promise<PaymentRow | null> {
  const { data, error } = await dbAdmin
    .from('payments')
    .select('id, reference, purpose, provider, amount, currency, status, fulfilled_at')
    .eq('reference', reference)
    .maybeSingle();
  if (error) throw error;
  return (data as PaymentRow | null) ?? null;
}

function normalizeAmount(value: unknown): number | null {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.trunc(parsed);
}

function normalizeCurrency(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const upper = value.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(upper) ? upper : null;
}

async function claimAcceptedPayment(
  payment: PaymentRow,
  providerPaymentId: string,
  amount: number,
  currency: string,
): Promise<void> {
  if (payment.status === 'succeeded' && payment.fulfilled_at) return;

  const claim = () =>
    claimSucceededPayment({
      reference: payment.reference,
      purpose: payment.purpose,
      providerPaymentId,
      amount,
      currency,
    });

  try {
    await claim();
  } catch (error) {
    const message =
      typeof (error as { message?: unknown })?.message === 'string'
        ? (error as { message: string }).message
        : String(error);
    if (!message.includes('PAYMENT_NOT_PAYABLE')) throw error;

    // Le paiement avait été clos trop tôt (expiration/réconciliation) alors que
    // le prestataire confirme l'encaissement : on le rouvre et on réessaie.
    const { error: resetError } = await dbAdmin
      .from('payments')
      .update({ status: 'pending', updated_at: new Date().toISOString() })
      .eq('id', payment.id)
      .in('status', ['failed', 'canceled', 'expired']);
    if (resetError) throw resetError;

    await claim();
  }
}

export async function processCinetpayNotify(
  body: Record<string, unknown>,
): Promise<{ handled: boolean; reason?: string }> {
  const reference = String(
    body?.cpm_trans_id || body?.transaction_id || body?.client_transaction_id || '',
  ).trim();
  if (!reference) {
    logger.warn('Notify CinetPay sans transaction_id');
    return { handled: false, reason: 'missing_reference' };
  }

  const payment = await findByReference(reference);
  if (!payment) {
    logger.warn('Notify CinetPay pour paiement inconnu', { reference });
    return { handled: false, reason: 'payment_not_found' };
  }
  if (payment.provider !== 'cinetpay') {
    logger.warn('Notify CinetPay pour un paiement d’un autre prestataire', {
      reference,
      provider: payment.provider,
    });
    return { handled: false, reason: 'provider_mismatch' };
  }

  const config = await resolveCinetpayConfig();
  const client = new CinetpayClient(config);
  const check = await client.checkPayment(reference);

  if (String(check.code) !== '00' || !check.data) {
    logger.warn('Vérification CinetPay non concluante', {
      reference,
      code: check.code,
      message: check.message,
    });
    return { handled: false, reason: 'check_failed' };
  }

  const status = normalizeCinetpayStatus(check.data.status);
  const mapped = mapCinetpayStatus(status);
  const now = new Date().toISOString();

  if (mapped === 'succeeded') {
    const announcedAmount = normalizeAmount(check.data.amount);
    const announcedCurrency = normalizeCurrency(check.data.currency);
    const expectedAmount = Math.trunc(Number(payment.amount));
    const expectedCurrency = String(payment.currency || '').toUpperCase();

    if (announcedAmount !== null && announcedAmount !== expectedAmount) {
      logger.warn('Notify CinetPay: montant incohérent', {
        reference,
        amount: announcedAmount,
        expectedAmount,
      });
      return { handled: false, reason: 'amount_mismatch' };
    }
    if (announcedCurrency && expectedCurrency && announcedCurrency !== expectedCurrency) {
      logger.warn('Notify CinetPay: devise incohérente', {
        reference,
        currency: announcedCurrency,
        expectedCurrency,
      });
      return { handled: false, reason: 'currency_mismatch' };
    }

    const providerPaymentId = String(check.data.operator_id || reference);
    await claimAcceptedPayment(
      payment,
      providerPaymentId,
      announcedAmount ?? expectedAmount,
      announcedCurrency ?? expectedCurrency,
    );

    const { error } = await dbAdmin
      .from('payments')
      .update({
        status: 'succeeded',
        cinetpay_status: status || 'ACCEPTED',
        provider_payment_id: providerPaymentId,
        paid_at: now,
        updated_at: now,
      })
      .eq('id', payment.id);
    if (error) {
      throw new PaymentServiceError('PAYMENT_UPDATE_FAILED', error.message, 500, { reference });
    }
    logger.info('Paiement CinetPay confirmé', { reference, status });
    return { handled: true };
  }

  if (mapped === 'failed' || mapped === 'canceled') {
    const { error } = await dbAdmin
      .from('payments')
      .update({
        status: mapped,
        cinetpay_status: status,
        failure_code: mapped === 'canceled' ? 'cinetpay_cancelled' : 'cinetpay_refused',
        failure_message: check.data.description ?? check.message ?? null,
        updated_at: now,
      })
      .eq('id', payment.id)
      .in('status', [...OPEN_PAYMENT_STATUSES]);
    if (error) throw error;
    logger.info('Paiement CinetPay échoué/refusé', { reference, status, mapped });
    return { handled: true };
  }

  // PENDING / WAITING_FOR_CUSTOMER / CREATED : rester en attente.
  const { error } = await dbAdmin
    .from('payments')
    .update({
      status: 'pending',
      cinetpay_status: status || 'PENDING',
      updated_at: now,
    })
    .eq('id', payment.id)
    .in('status', [...OPEN_PAYMENT_STATUSES]);
  if (error) throw error;
  return { handled: true };
}
