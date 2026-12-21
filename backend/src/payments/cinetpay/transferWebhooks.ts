/**
 * Traitement des notifications de transfert CinetPay.
 *
 * Le webhook POST est purement un déclencheur : on reconfirme TOUJOURS l'état
 * réel via `POST /v1/transfer/check/money` avant d'activer ou de clore un transfert.
 * Toutes les transitions sont idempotentes et ne rétrogradent jamais un
 * transfert réussi. Les erreurs techniques remontent au routeur (500/502) pour
 * que CinetPay rejoue la notification.
 */

import { dbAdmin } from '../../config/db';
import { logger } from '../../lib/logger';
import { PaymentServiceError } from '../errors';
import { applyRefundProviderStatus } from '../service/refund';
import { markPayoutPaid, markPayoutFailed } from '../service/payout';
import { resolveCinetpayConfig } from './config';
import { getProviderConfig } from '../../config/paymentProviders';
import { CinetpayTransferClient } from './transferClient';
import { extractTransferStatus, extractSendingStatus, mapCinetpayTransferStatus, TERMINAL_TRANSFER_STATUSES } from './transfers';

interface RefundRow {
  id: string;
  payment_id: string;
  provider_refund_id: string;
  status: string;
  amount: number | string;
  currency: string;
}

interface PayoutRow {
  id: string;
  reference: string;
  provider_transfer_id: string;
  status: string;
  net_amount: number | string;
  currency: string;
  gerant_clerk_user_id: string;
  reservation_id: string | null;
}

async function findRefundByProviderId(providerRefundId: string): Promise<RefundRow | null> {
  const { data, error } = await dbAdmin
    .from('payment_refunds')
    .select('id, payment_id, provider_refund_id, status, amount, currency')
    .eq('provider_refund_id', providerRefundId)
    .maybeSingle();
  if (error) throw error;
  return (data as RefundRow | null) ?? null;
}

async function findPayoutByProviderId(providerTransferId: string): Promise<PayoutRow | null> {
  const { data, error } = await dbAdmin
    .from('payment_payouts')
    .select('id, reference, provider_transfer_id, status, net_amount, currency, gerant_clerk_user_id, reservation_id')
    .eq('provider_transfer_id', providerTransferId)
    .maybeSingle();
  if (error) throw error;
  return (data as PayoutRow | null) ?? null;
}


export async function processCinetpayTransferNotify(
  body: Record<string, unknown>,
): Promise<{ handled: boolean; reason?: string }> {
  const transactionId = String(
    body?.transaction_id || body?.client_transaction_id || '',
  ).trim();
  const lot = String(body?.lot || '').trim();
  
  if (!transactionId && !lot) {
    logger.warn('Notify CinetPay Transfer sans transaction_id ni lot');
    return { handled: false, reason: 'missing_identifier' };
  }

  await resolveCinetpayConfig();
  const dbCfg = await getProviderConfig<Record<string, any>>('cinetpay', true);
  const transfer = (dbCfg?.transfer as any) || {};
  const client = new (CinetpayTransferClient as any)({
    apiKey: transfer.apiKey || process.env.CINETPAY_TRANSFER_API_KEY || '',
    password: transfer.password || process.env.CINETPAY_TRANSFER_PASSWORD || '',
    baseUrl: transfer.baseUrl || process.env.CINETPAY_TRANSFER_BASE_URL || 'https://client.cinetpay.com',
    timeoutMs: Number(transfer.timeoutMs || process.env.CINETPAY_TRANSFER_TIMEOUT_MS || 15000),
  });
  
  try {
    // Vérifie le statut du transfert
    const check = await client.checkTransfer({
      transaction_id: transactionId || undefined,
      client_transaction_id: transactionId ? undefined : lot,
      lot: lot || undefined,
    });

    if (String(check.code) !== '00' || !check.data || check.data.length === 0) {
      logger.warn('Vérification CinetPay Transfer non concluante', {
        transactionId,
        lot,
        code: check.code,
        message: check.message,
      });
      return { handled: false, reason: 'check_failed' };
    }

    const transferData = check.data[0];
    const treatmentStatus = extractTransferStatus(check);
    const sendingStatus = extractSendingStatus(check);
    const mappedStatus = treatmentStatus ? mapCinetpayTransferStatus(treatmentStatus) : null;
    const now = new Date().toISOString();

    // Vérifie si c'est un remboursement
    const refund = await findRefundByProviderId(transferData.transaction_id);
    if (refund) {
      return await processRefundNotification(refund, treatmentStatus, sendingStatus, mappedStatus, now);
    }

    // Vérifie si c'est un reversement
    const payout = await findPayoutByProviderId(transferData.transaction_id);
    if (payout) {
      return await processPayoutNotification(payout, treatmentStatus, sendingStatus, mappedStatus, now);
    }

    logger.warn('Notification CinetPay Transfer non identifiée', {
      transactionId,
      lot,
      treatmentStatus,
      sendingStatus,
    });
    return { handled: false, reason: 'transfer_not_found' };
  } catch (error) {
    logger.error('Erreur lors du traitement de la notification CinetPay Transfer', {
      error: error instanceof Error ? error.message : String(error),
      transactionId,
      lot,
    });
    return { handled: false, reason: 'processing_error' };
  }
}

async function processRefundNotification(
  refund: RefundRow,
  treatmentStatus: string | null,
  sendingStatus: string | null,
  mappedStatus: string | null,
  now: string,
): Promise<{ handled: boolean; reason?: string }> {
  if (!treatmentStatus || !mappedStatus) {
    logger.warn('Statut de remboursement CinetPay Transfer invalide', {
      refundId: refund.id,
      treatmentStatus,
      sendingStatus,
    });
    return { handled: false, reason: 'invalid_status' };
  }

  // Si le statut est terminal, on met à jour le remboursement
  if (TERMINAL_TRANSFER_STATUSES.has(treatmentStatus as any)) {
    if (mappedStatus === 'succeeded') {
      await applyRefundProviderStatus(refund.id, 'COMPLETED');
      logger.info('Remboursement CinetPay Transfer réussi', {
        refundId: refund.id,
        treatmentStatus,
        sendingStatus,
      });
      return { handled: true };
    } else if (mappedStatus === 'failed') {
      await applyRefundProviderStatus(refund.id, 'REJECTED');
      logger.info('Remboursement CinetPay Transfer échoué', {
        refundId: refund.id,
        treatmentStatus,
        sendingStatus,
      });
      return { handled: true };
    }
  }

  // Statut en cours de traitement
  const { error } = await dbAdmin
    .from('payment_refunds')
    .update({
      provider_status: treatmentStatus,
      updated_at: now,
    })
    .eq('id', refund.id)
    .in('status', ['processing', 'manual_required']);

  if (error) {
    throw new PaymentServiceError('REFUND_UPDATE_FAILED', error.message, 500, { refundId: refund.id });
  }

  logger.info('Remboursement CinetPay Transfer en cours', {
    refundId: refund.id,
    treatmentStatus,
    sendingStatus,
  });
  return { handled: true };
}

async function processPayoutNotification(
  payout: PayoutRow,
  treatmentStatus: string | null,
  sendingStatus: string | null,
  mappedStatus: string | null,
  now: string,
): Promise<{ handled: boolean; reason?: string }> {
  if (!treatmentStatus || !mappedStatus) {
    logger.warn('Statut de reversement CinetPay Transfer invalide', {
      payoutId: payout.id,
      treatmentStatus,
      sendingStatus,
    });
    return { handled: false, reason: 'invalid_status' };
  }

  // Si le statut est terminal, on met à jour le reversement
  if (TERMINAL_TRANSFER_STATUSES.has(treatmentStatus as any)) {
    if (mappedStatus === 'succeeded') {
      await markPayoutPaid(payout as any, { id: payout.provider_transfer_id });
      logger.info('Reversement CinetPay Transfer réussi', {
        payoutId: payout.id,
        treatmentStatus,
        sendingStatus,
      });
      return { handled: true };
    } else if (mappedStatus === 'failed') {
      await markPayoutFailed(
        payout as any,
        treatmentStatus.toLowerCase(),
        `Reversement refusé par CinetPay: ${treatmentStatus}`,
      );
      logger.info('Reversement CinetPay Transfer échoué', {
        payoutId: payout.id,
        treatmentStatus,
        sendingStatus,
      });
      return { handled: true };
    }
  }

  // Statut en cours de traitement
  const { error } = await dbAdmin
    .from('payment_payouts')
    .update({
      failure_code: null,
      failure_message: null,
      updated_at: now,
    })
    .eq('id', payout.id)
    .in('status', ['scheduled', 'processing']);

  if (error) {
    throw new PaymentServiceError('PAYOUT_UPDATE_FAILED', error.message, 500, { payoutId: payout.id });
  }

  logger.info('Reversement CinetPay Transfer en cours', {
    payoutId: payout.id,
    treatmentStatus,
    sendingStatus,
  });
  return { handled: true };
}