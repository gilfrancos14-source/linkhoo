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
import {
  applyDriverPayoutProviderStatus,
  findDriverPayoutByProviderTransferIds,
  type DriverPayoutRow,
} from '../../services/driverPayouts';
import { resolveCinetpayTransferConfig } from './transferConfig';
import { CinetpayTransferClient, isCinetpayTransferNotFoundError } from './transferClient';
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

  const client = new (CinetpayTransferClient as any)(
    await resolveCinetpayTransferConfig(),
  );

  // Vérifie le statut du transfert.
  // Les erreurs techniques (réseau, config, API) sont volontairement propagees
  // au routeur qui repond 500/502 pour que CinetPay rejoue la notification.
  // Seuls les cas metier idempotents (identifiant absent, transfert inconnu,
  // statut invalide, verification non concluante) renvoient un 200 explicite.
  let check;
  try {
    check = await client.checkTransfer({
      transaction_id: transactionId || undefined,
      client_transaction_id: transactionId ? undefined : lot,
      lot: lot || undefined,
    });
  } catch (error) {
    // Transfert inconnu chez CinetPay (code 723) : cas métier idempotent,
    // inutile de faire rejouer la notification.
    if (isCinetpayTransferNotFoundError(error)) {
      logger.warn('Vérification CinetPay Transfer : transfert introuvable', {
        transactionId,
        lot,
      });
      return { handled: false, reason: 'check_failed' };
    }
    throw error;
  }

  const checkCode = String(check.code);
  if ((checkCode !== '0' && checkCode !== '00') || !check.data || check.data.length === 0) {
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

  // Vérifie si c'est un remboursement. Si notre mise à jour post-envoi n'a pas
  // encore eu lieu, le provider_refund_id stocké est notre client id (REF-).
  const providerTransactionId = transferData.transaction_id?.trim() || null;
  const clientTransactionId = transferData.client_transaction_id?.trim() || null;
  let refund = providerTransactionId ? await findRefundByProviderId(providerTransactionId) : null;
  if (!refund && clientTransactionId) {
    refund = await findRefundByProviderId(clientTransactionId);
  }
  if (refund) {
    return await processRefundNotification(
      { ...refund, provider_refund_id: providerTransactionId || refund.provider_refund_id },
      treatmentStatus,
      sendingStatus,
      mappedStatus,
      now,
    );
  }

  // Vérifie si c'est un reversement. Si notre mise à jour post-envoi n'a pas
  // encore eu lieu, le provider_transfer_id stocké est notre client id.
  let payout = providerTransactionId ? await findPayoutByProviderId(providerTransactionId) : null;
  if (!payout && clientTransactionId) {
    payout = await findPayoutByProviderId(clientTransactionId);
  }
  if (payout) {
    return await processPayoutNotification(
      { ...payout, provider_transfer_id: providerTransactionId || payout.provider_transfer_id },
      treatmentStatus,
      sendingStatus,
      mappedStatus,
      now,
    );
  }

  // Vérifie si c'est un retrait chauffeur (driver_payouts, table postgres).
  const driverPayout = await findDriverPayoutByProviderTransferIds([
    providerTransactionId,
    clientTransactionId,
  ]);
  if (driverPayout) {
    return await processDriverPayoutNotification(
      driverPayout,
      providerTransactionId ?? driverPayout.provider_transfer_id ?? '',
      treatmentStatus,
      sendingStatus,
      mappedStatus,
    );
  }

  logger.warn('Notification CinetPay Transfer non identifiée', {
    transactionId,
    lot,
    treatmentStatus,
    sendingStatus,
  });
  return { handled: false, reason: 'transfer_not_found' };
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

  // Un remboursement déjà réussi n'est jamais rétrogradé par un événement tardif.
  if (refund.status === 'succeeded') {
    return { handled: true };
  }

  // Si le statut est terminal, on met à jour le remboursement
  if (TERMINAL_TRANSFER_STATUSES.has(treatmentStatus as any)) {
    if (mappedStatus === 'succeeded') {
      await applyRefundProviderStatus(refund.id, 'COMPLETED', refund.provider_refund_id);
      logger.info('Remboursement CinetPay Transfer réussi', {
        refundId: refund.id,
        treatmentStatus,
        sendingStatus,
      });
      return { handled: true };
    } else if (mappedStatus === 'failed') {
      await applyRefundProviderStatus(refund.id, 'REJECTED', refund.provider_refund_id);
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
      provider_refund_id: refund.provider_refund_id,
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
      await markPayoutPaid(payout as any, {
        id: payout.provider_transfer_id || payout.reference,
      });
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

async function processDriverPayoutNotification(
  payout: DriverPayoutRow,
  providerTransferId: string,
  treatmentStatus: string | null,
  sendingStatus: string | null,
  mappedStatus: string | null,
): Promise<{ handled: boolean; reason?: string }> {
  if (!treatmentStatus || !mappedStatus) {
    logger.warn('Statut de retrait chauffeur CinetPay Transfer invalide', {
      payoutId: payout.id,
      treatmentStatus,
      sendingStatus,
    });
    return { handled: false, reason: 'invalid_status' };
  }

  if (TERMINAL_TRANSFER_STATUSES.has(treatmentStatus as any)) {
    if (mappedStatus === 'succeeded') {
      await applyDriverPayoutProviderStatus(payout.id, 'paid', { providerTransferId });
      logger.info('Retrait chauffeur CinetPay Transfer réussi', {
        payoutId: payout.id,
        treatmentStatus,
        sendingStatus,
      });
      return { handled: true };
    }
    if (mappedStatus === 'failed') {
      await applyDriverPayoutProviderStatus(payout.id, 'failed', {
        providerTransferId: providerTransferId || undefined,
        failureCode: treatmentStatus.toLowerCase(),
        failureMessage: `Retrait chauffeur refusé par CinetPay: ${treatmentStatus}`,
      });
      logger.info('Retrait chauffeur CinetPay Transfer échoué', {
        payoutId: payout.id,
        treatmentStatus,
        sendingStatus,
      });
      return { handled: true };
    }
  }

  // Statut en cours : simple heartbeat pour laisser la réconciliation ouverte.
  await applyDriverPayoutProviderStatus(payout.id, 'processing');
  logger.info('Retrait chauffeur CinetPay Transfer en cours', {
    payoutId: payout.id,
    treatmentStatus,
    sendingStatus,
  });
  return { handled: true };
}