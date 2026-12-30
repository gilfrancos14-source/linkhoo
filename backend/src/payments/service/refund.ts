/**
 * Remboursements pawaPay (phase 3).
 *
 * Règle produit : un remboursement est TOTAL, sauf en cas d'annulation : une
 * retenue de 3 % est partagée moitié-moitié (1,5 % plateforme, 1,5 % gérant)
 * et le client reçoit 97 %.
 *
 * Séquence :
 *   1. `payment_request_refund` réserve le montant SOUS VERROU et met à jour
 *      la réservation (le plafond cumulé est vérifié en SQL) ;
 *   2. appel provider (`POST /v2/refunds`) ;
 *   3. si le provider refuse DÉFINITIVEMENT (4xx), `payment_cancel_refund`
 *      rend le montant à la réservation ;
 *   4. si l'issue est incertaine (timeout, 5xx), la ligne reste `processing` :
 *      le webhook ou la réconciliation tranche.
 */

import { dbAdmin } from '../../config/db';
import { PawapayConfigError, resolvePawapayConfig } from '../pawapay/config';
import {
  CinetpayTransferConfigError,
  resolveCinetpayTransferConfig,
} from '../cinetpay/transferConfig';
import {
  CinetpayTransferClient,
  CinetpayTransferApiError,
  isCinetpayTransferNotFoundError,
  type CinetpayTransferCheckResponse,
} from '../cinetpay/transferClient';
import { PaymentServiceError } from '../errors';
import { PawapayApiError, PawapayClient } from '../pawapay/client';
import { createRefundId } from '../pawapay/utils';
import type { PawapayWebhookEvent } from '../pawapay/webhooks';
import type { PawapayCurrency } from '../pawapay/types';
import type { RefundStatus } from '../types';
import { splitCancellationFee } from '../cancellation';
import {
  reconcileMissionRefundState,
  reconcileReservationRefundState,
} from './refundReconcile';
import { cancelCancellationFeePayout, scheduleCancellationFeePayout } from './payout';
import {
  TRANSFER_AMOUNT_LIMITS,
  validateTransferAmount,
  floorTransferAmount,
  formatPhoneNumberForTransfer,
  generateClientTransactionId,
  handleTokenRefresh,
  extractTransferStatus,
  mapCinetpayTransferStatus,
} from '../cinetpay/transfers';
import { cinetpayTransferNotifyUrl } from '../returnUrl';
import type { MarketCode } from '../../config/markets';

export type RefundReason =
  | 'client_cancellation'
  | 'gerant_refusal'
  | 'gerant_cancellation'
  | 'auto_expiry'
  | 'platform_cancellation'
  | 'dispute'
  | 'goodwill'
  | 'other';

export type RefundMissReason =
  | 'not_paid'
  | 'already_refunded'
  | 'no_provider_payment'
  | 'provider_refused'
  | 'provider_not_supported_yet';

export interface RefundOutcome {
  readonly requested: boolean;
  readonly status: RefundStatus | null;
  readonly refundId: string | null;
  readonly reason?: RefundMissReason;
  readonly details?: string;
  /** Frais d'annulation conservés par la plateforme (1,5 %). */
  readonly platformFee?: number;
  /** Part de la retenue reversée au gérant (1,5 %). */
  readonly gerantFee?: number;
  /** Montant effectivement renvoyé au client (97 %). */
  readonly clientAmount?: number;
}

interface ReservationRefundRow {
  id: string;
  payment_id: string | null;
  payment_status: string;
}

interface RefundablePayment {
  id: string;
  status: string;
  amount: number;
  currency: string;
  provider: string;
  provider_payment_id: string | null;
  gerant_clerk_user_id: string | null;
  market: string;
  reservation_id?: string | null;
  mission_id?: string | null;
  client_id?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface RequestPaymentRefundInput {
  readonly paymentId: string;
  /**
   * Montant à rembourser (borné au restant remboursable). Par défaut tout le
   * restant. Sert aux remboursements partiels exceptionnels.
   */
  readonly amount?: number;
  readonly reason: RefundReason;
  readonly requestedBy: string;
  readonly reasonDetails?: string | null;
  readonly reservationId?: string | null;
  readonly missionId?: string | null;
  /**
   * Force ou désactive la retenue d'annulation de 3 %. Par défaut, seule une
   * réservation annulée par le client y est soumise.
   */
  readonly applyCancellationFee?: boolean;
}

const REASON_DETAILS: Record<RefundReason, string> = {
  client_cancellation: 'Annulation par le client',
  gerant_refusal: 'Réservation refusée par le gérant',
  gerant_cancellation: 'Annulation par le gérant',
  auto_expiry: 'Réservation expirée faute de paiement',
  platform_cancellation: 'Annulation par la plateforme',
  dispute: 'Litige',
  goodwill: 'Geste commercial',
  other: 'Remboursement',
};

const ALIVE_REFUND_STATUSES = ['requested', 'processing', 'succeeded', 'manual_required'] as const;

/**
 * Motifs qui déclenchent la retenue d'annulation (3 %).
 *
 * Uniquement l'annulation par le CLIENT : c'est lui qui a réservé et
 * annulé. Un refus ou une annulation du gérant, une décision de la
 * plateforme ne sont pas pénalisés — le montant remboursé reste celui
 * décidé (back-office).
 */
const CANCELLATION_REFUND_REASONS = new Set<RefundReason>(['client_cancellation']);

// NOTE : pas de table de codes motif : l'API pawaPay de remboursement
// N'ACCEPTE PAS le champ `reason` (voir payments/pawapay/types.ts). Le motif
// reste stocké côté base via `p_reason_details`.

async function fetchReservation(reservationId: string): Promise<ReservationRefundRow | null> {
  const { data, error } = await dbAdmin
    .from('reservations')
    .select('id, payment_id, payment_status')
    .eq('id', reservationId)
    .maybeSingle();

  if (error) throw error;
  return (data as ReservationRefundRow | null) ?? null;
}

async function fetchPaymentById(paymentId: string): Promise<RefundablePayment | null> {
  const { data, error } = await dbAdmin
    .from('payments')
    .select(
      'id, status, amount, currency, provider, provider_payment_id, gerant_clerk_user_id, market, reservation_id, mission_id, client_id, metadata',
    )
    .eq('id', paymentId)
    .maybeSingle();
  if (error) throw error;
  return (data as RefundablePayment | null) ?? null;
}

async function fetchRefundablePayment(
  reservation: ReservationRefundRow,
): Promise<RefundablePayment | null> {
  const columns =
    'id, status, amount, currency, provider, provider_payment_id, gerant_clerk_user_id, market, reservation_id, mission_id, client_id, metadata';

  if (reservation.payment_id) {
    const { data, error } = await dbAdmin
      .from('payments')
      .select(columns)
      .eq('id', reservation.payment_id)
      .maybeSingle();
    if (error) throw error;
    if (data) return data as RefundablePayment;
  }

  const { data, error } = await dbAdmin
    .from('payments')
    .select(columns)
    .eq('reservation_id', reservation.id)
    .eq('status', 'succeeded')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return (data as RefundablePayment | null) ?? null;
}

async function alreadyRefundedAmount(paymentId: string): Promise<number> {
  const { data, error } = await dbAdmin
    .from('payment_refunds')
    .select('amount, policy_snapshot')
    .eq('payment_id', paymentId)
    .in('status', [...ALIVE_REFUND_STATUSES]);

  if (error) throw error;
  // Les retenues d'annulation (part plateforme + part gérant) sont conservées
  // : elles comptent comme déjà remboursées, sinon un second appel les reverserait.
  return (
    (data as
      | {
          amount: number | string;
          policy_snapshot?: { platform_fee?: number; gerant_fee?: number } | null;
        }[]
      | null) ?? []
  ).reduce((sum, row) => {
    const platformFee = Number(row.policy_snapshot?.platform_fee ?? 0);
    const gerantFee = Number(row.policy_snapshot?.gerant_fee ?? 0);
    return (
      sum +
      Number(row.amount) +
      (Number.isFinite(platformFee) ? platformFee : 0) +
      (Number.isFinite(gerantFee) ? gerantFee : 0)
    );
  }, 0);
}

async function updateRefund(
  refundId: string,
  patch: Record<string, unknown>,
): Promise<void> {
  const { error } = await dbAdmin
    .from('payment_refunds')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', refundId);
  if (error) throw error;
}

async function updateRefundWithProviderRefund(
  refundId: string,
  providerRefundId: string,
  status: 'processing' | 'succeeded' | 'failed',
  providerStatus?: string,
): Promise<void> {
  const now = new Date().toISOString();
  const { error } = await dbAdmin
    .from('payment_refunds')
    .update({
      provider_refund_id: providerRefundId,
      status: status === 'succeeded' ? 'succeeded' : 'processing',
      provider_status: providerStatus || status.toUpperCase(),
      updated_at: now,
      ...(status === 'succeeded' ? { completed_at: now } : {}),
    })
    .eq('id', refundId);
  if (error) throw error;
}

interface CinetpayRefundContact {
  clientPhone: string;
  marketCode: MarketCode;
  clientName: string;
  clientEmail: string;
}

async function resolveCinetpayRefundContact(
  payment: RefundablePayment,
  reservationIdOverride?: string | null,
  missionIdOverride?: string | null,
): Promise<CinetpayRefundContact> {
  const metadata = (payment.metadata ?? {}) as Record<string, unknown>;
  const reservationId =
    reservationIdOverride ||
    payment.reservation_id ||
    (typeof metadata.reservation_id === 'string' ? metadata.reservation_id : null);

  if (reservationId) {
    const { data, error } = await dbAdmin
      .from('reservations')
      .select('client_phone, market_code, client_name, client_email')
      .eq('id', reservationId)
      .maybeSingle();
    if (error) {
      throw new PaymentServiceError(
        'PAYMENT_NOT_FOUND',
        `Impossible de récupérer les informations de la réservation: ${error.message}`,
        500,
      );
    }
    const reservation = data as
      | {
          client_phone?: string | null;
          market_code?: string | null;
          client_name?: string | null;
          client_email?: string | null;
        }
      | null;
    const phone = reservation?.client_phone?.trim() ?? '';
    if (phone) {
      return {
        clientPhone: phone,
        marketCode: (reservation?.market_code || payment.market) as MarketCode,
        clientName:
          reservation?.client_name?.trim() ||
          (typeof metadata.client_name === 'string' ? metadata.client_name : '') ||
          'Client',
        clientEmail:
          reservation?.client_email?.trim() ||
          (typeof metadata.client_email === 'string' ? metadata.client_email : ''),
      };
    }
  }

  const missionId =
    missionIdOverride ||
    payment.mission_id ||
    (typeof metadata.mission_id === 'string' ? metadata.mission_id : null);

  if (missionId) {
    const { data, error } = await dbAdmin
      .from('missions')
      .select('client_phone_number, client_id, market')
      .eq('id', missionId)
      .maybeSingle();
    if (error) {
      throw new PaymentServiceError(
        'PAYMENT_NOT_FOUND',
        `Impossible de récupérer les informations de la mission: ${error.message}`,
        500,
      );
    }
    const mission = data as
      | {
          client_phone_number?: string | null;
          client_id?: string | null;
          market?: string | null;
        }
      | null;
    let phone = mission?.client_phone_number?.trim() ?? '';
    let clientName = typeof metadata.client_name === 'string' ? metadata.client_name : '';
    let clientEmail = typeof metadata.client_email === 'string' ? metadata.client_email : '';

    if ((!phone || !clientName) && mission?.client_id) {
      const { data: clientData, error: clientError } = await dbAdmin
        .from('clients')
        .select('nom, prenom, telephone, email')
        .eq('id', mission.client_id)
        .maybeSingle();
      if (clientError) {
        throw new PaymentServiceError(
          'PAYMENT_NOT_FOUND',
          `Impossible de récupérer les informations du client: ${clientError.message}`,
          500,
        );
      }
      const client = clientData as
        | {
            nom?: string | null;
            prenom?: string | null;
            telephone?: string | null;
            email?: string | null;
          }
        | null;
      if (!phone) phone = client?.telephone?.trim() ?? '';
      if (!clientName) clientName = `${client?.prenom ?? ''} ${client?.nom ?? ''}`.trim();
      if (!clientEmail) clientEmail = client?.email?.trim() ?? '';
    }

    if (phone) {
      return {
        clientPhone: phone,
        marketCode: (mission?.market || payment.market) as MarketCode,
        clientName: clientName || 'Client',
        clientEmail,
      };
    }
  }

  throw new PaymentServiceError(
    'REFUND_MANUAL_REQUIRED',
    'Le numéro de téléphone client est requis pour un remboursement CinetPay.',
    400,
  );
}

/**
 * Résout le marché d'un remboursement CinetPay AVANT la RPC
 * `payment_request_refund`, afin d'arrondir le montant au multiple de 5 exigé
 * par l'API de transfert. Même ordre de résolution que
 * `resolveCinetpayRefundContact` : réservation, puis mission, puis paiement.
 */
async function resolveCinetpayRefundMarket(
  payment: RefundablePayment,
  reservationId: string | null,
  missionId: string | null,
): Promise<MarketCode> {
  if (reservationId) {
    const { data } = await dbAdmin
      .from('reservations')
      .select('market_code')
      .eq('id', reservationId)
      .maybeSingle();
    const market = (data as { market_code?: string | null } | null)?.market_code?.trim();
    if (market) return market as MarketCode;
  }
  if (missionId) {
    const { data } = await dbAdmin
      .from('missions')
      .select('market')
      .eq('id', missionId)
      .maybeSingle();
    const market = (data as { market?: string | null } | null)?.market?.trim();
    if (market) return market as MarketCode;
  }
  return payment.market as MarketCode;
}

/**
 * Arrondit au multiple de 5 un remboursement CinetPay avant la RPC.
 *
 * Retourne `amount` inchangé si le marché n'a pas de transfert configuré
 * (NE/CG/GA) ou si l'arrondi passe sous le minimum du marché : dans ces cas,
 * `processCinetpayRefund` lèvera `PAYOUT_AMOUNT_INVALID` et la ligne partira
 * en `manual_required` via le chemin existant.
 */
async function snapCinetpayRefundAmount(
  payment: RefundablePayment,
  amount: number,
  reservationId: string | null,
  missionId: string | null,
): Promise<number> {
  const market = await resolveCinetpayRefundMarket(payment, reservationId, missionId);
  const limits = TRANSFER_AMOUNT_LIMITS[market];
  if (!limits || (limits.min === 0 && limits.max === 0)) return amount;
  const snapped = floorTransferAmount(amount);
  return snapped >= limits.min ? snapped : amount;
}

interface CinetpayRefundContext {
  reservationId?: string | null;
  missionId?: string | null;
  platformFee?: number;
  gerantFee?: number;
  cancellation?: boolean;
  /** Garde-fou : un seul rafraîchissement de token par remboursement. */
  tokenRetried?: boolean;
}

async function processCinetpayRefund(
  payment: RefundablePayment,
  refundAmount: number,
  _reason: string,
  refundId: string,
  context: CinetpayRefundContext = {},
): Promise<RefundOutcome> {
  let transferClient: any = null;
  void _reason;
  try {
    const contact = await resolveCinetpayRefundContact(
      payment,
      context.reservationId,
      context.missionId,
    );

    // Valide le montant pour le marché
    const { valid, error: amountError } = validateTransferAmount(
      contact.marketCode,
      refundAmount,
    );

    if (!valid) {
      throw new PaymentServiceError('PAYOUT_AMOUNT_INVALID', `Montant invalide pour ce march?: ${amountError || 'invalide'}`, 400);
    }

    // Formate le numéro de téléphone
    const { prefix, phone, error: phoneError } = formatPhoneNumberForTransfer(
      contact.clientPhone,
      contact.marketCode,
    );

    if (phoneError) {
      throw new PaymentServiceError('PAYOUT_DETAILS_INCOMPLETE', `Formatage du numéro de téléphone échoué : ${phoneError}`, 400);
    }

    // Récupère la configuration transfert CinetPay (DB/env, avec /v1)
    transferClient = new (CinetpayTransferClient as any)(
      await resolveCinetpayTransferConfig(),
    );

    // Ajoute le contact si nécessaire
    await transferClient.addContact([{
      prefix,
      phone,
      name: contact.clientName,
      surname: '',
      email: contact.clientEmail,
    }]);

    // Le client_transaction_id est généré et persisté AVANT l'appel réseau :
    // si la réponse est perdue, la réconciliation et le webhook retrouvent la
    // ligne via ce client id sans risquer d'émettre un second remboursement.
    // En cas de retry (token expiré), on réutilise l'identifiant déjà réservé.
    let clientTransactionId: string | null = null;
    const { data: existingRefund, error: existingError } = await dbAdmin
      .from('payment_refunds')
      .select('provider_refund_id')
      .eq('id', refundId)
      .maybeSingle();
    if (existingError) {
      throw new PaymentServiceError(
        'PAYMENT_REFUND_FAILED',
        `Impossible de relire le remboursement CinetPay : ${existingError.message}`,
        500,
        { refundId },
      );
    }
    const existingProviderRefundId = (
      existingRefund as { provider_refund_id?: string | null } | null
    )?.provider_refund_id;
    if (existingProviderRefundId && existingProviderRefundId.startsWith('REF-')) {
      clientTransactionId = existingProviderRefundId;
    }

    if (!clientTransactionId) {
      clientTransactionId = generateClientTransactionId('REF');
      const { error: persistError } = await dbAdmin
        .from('payment_refunds')
        .update({
          provider_refund_id: clientTransactionId,
          status: 'processing',
          provider_status: 'INITIATED',
          updated_at: new Date().toISOString(),
        })
        .eq('id', refundId);
      if (persistError) {
        throw new PaymentServiceError(
          'PAYMENT_REFUND_FAILED',
          `Impossible de réserver le remboursement CinetPay : ${persistError.message}`,
          500,
          { refundId },
        );
      }
    }

    // Envoie le remboursement
    const sendResponse = await transferClient.sendMoney({
      contacts: [{
        prefix,
        phone,
        amount: refundAmount,
        notify_url: cinetpayTransferNotifyUrl(),
        client_transaction_id: clientTransactionId,
      }],
    });

    // Extrait l'ID de transaction provider (à défaut, garde le client id)
    const providerRefundId = sendResponse.data[0]?.transaction_id || clientTransactionId;

    // Met à jour le remboursement dans la base de données
    await updateRefundWithProviderRefund(
      refundId,
      providerRefundId,
      'processing',
      sendResponse.data[0]?.treatment_status || 'NEW',
    );

    // Comme pour pawaPay, la part gérant de la retenue d'annulation lui est
    // reversée via un payout dédié, uniquement après acceptation du provider.
    const gerantFee = Number(context.gerantFee ?? 0);
    if (context.cancellation && gerantFee > 0) {
      const reservationId = context.reservationId ?? payment.reservation_id ?? null;
      if (!reservationId || !payment.gerant_clerk_user_id) {
        console.warn('[refund] part gérant non reversée : cible inconnue', {
          refundId,
          reservationId,
          missionId: context.missionId ?? payment.mission_id ?? null,
        });
      } else {
        try {
          await scheduleCancellationFeePayout({
            refundId,
            reservationId,
            paymentId: payment.id,
            gerantClerkUserId: payment.gerant_clerk_user_id,
            market: payment.market as Parameters<typeof scheduleCancellationFeePayout>[0]['market'],
            currency: payment.currency,
            amount: gerantFee,
          });
        } catch (payoutError) {
          console.error('[refund] payout part gérant impossible :', payoutError);
        }
      }
    }

    // Retourne le statut de traitement
    return {
      requested: true,
      status: 'processing',
      refundId,
      platformFee: Number(context.platformFee ?? 0),
      gerantFee,
      clientAmount: refundAmount,
    };
  } catch (error) {
    // Si c'est une erreur CinetPay, on gère le rafraîchissement du token.
    // Un seul nouvel essai : sans borne, un token continuellement refusé
    // relancerait `processCinetpayRefund` indéfiniment.
    if (
      error instanceof CinetpayTransferApiError &&
      !context.tokenRetried
    ) {
      const shouldRetry = await handleTokenRefresh(transferClient, error);
      if (shouldRetry) {
        return processCinetpayRefund(payment, refundAmount, _reason, refundId, {
          ...context,
          tokenRetried: true,
        });
      }
    }

    // Contexte client incomplet (téléphone introuvable, etc.) : la ligne de
    // remboursement reste réservée et un humain doit compléter le dossier.
    if (error instanceof PaymentServiceError) {
      await updateRefund(refundId, {
        status: 'manual_required',
        provider_status: error.code,
      });
      return {
        requested: true,
        status: 'manual_required',
        refundId,
        reason: 'provider_refused',
        details: error.message,
      };
    }

    // Une configuration CinetPay indisponible n'est pas un refus du provider :
    // le remboursement reste en vol pour être repris (ne jamais l'annuler).
    const definitive =
      error instanceof CinetpayTransferApiError &&
      error.statusCode !== null &&
      error.statusCode >= 400 &&
      error.statusCode < 500 &&
      error.statusCode !== 408;

    if (!definitive) {
      await updateRefund(refundId, {
        status: 'processing',
        provider_status: 'unconfirmed',
      });
      return {
        requested: true,
        status: 'processing',
        refundId,
        details: error instanceof Error ? error.message : String(error),
      };
    }

    const { error: cancelError } = await dbAdmin.rpc('payment_cancel_refund', {
      p_refund_id: refundId,
    });
    if (cancelError) {
      console.error('[refund] compensation impossible:', cancelError.message);
    } else {
      await updateRefund(refundId, {
        status: 'failed',
        provider_status: 'REJECTED',
      });
      try {
        await cancelCancellationFeePayout(refundId, 'provider_refused');
      } catch (payoutError) {
        console.error('[refund] annulation payout part gérant impossible :', payoutError);
      }
    }

    return {
      requested: true,
      status: 'failed',
      refundId,
      reason: 'provider_refused',
      details: error instanceof Error ? error.message : String(error),
    };
  }
}

function rpcMiss(error: { message?: string }): RefundMissReason | null {
  const message = error.message ?? '';
  if (message.includes('REFUND_EXCEEDS_PAYMENT')) return 'already_refunded';
  if (message.includes('PAYMENT_NOT_REFUNDABLE')) return 'not_paid';
  return null;
}

/**
 * À appeler après un refund `succeeded` pour aligner `reservations`
 * (statut + payment_status) sur l'état réel des refunds. Idempotent.
 *
 * On fait DEUX requêtes explicites plutôt qu'un joint la base
 * `payments:payment_id(...)` : le joint ne fonctionne que si la FK est
 * exposée par PostgREST, et il casse silencieusement sinon.
 */
async function reconcileFromRefundId(refundId: string): Promise<void> {
  const { data: refundRow, error: refundError } = await dbAdmin
    .from('payment_refunds')
    .select('payment_id, mission_id')
    .eq('id', refundId)
    .maybeSingle();
  if (refundError) {
    console.warn('[refund] reconcile lookup refund échoué', {
      refundId,
      error: refundError.message,
    });
    return;
  }

  const refund = refundRow as { payment_id?: string | null; mission_id?: string | null } | null;
  const paymentId = refund?.payment_id;
  if (!paymentId) return;

  const { data: paymentRow, error: paymentError } = await dbAdmin
    .from('payments')
    .select('reservation_id, mission_id')
    .eq('id', paymentId)
    .maybeSingle();
  if (paymentError) {
    console.warn('[refund] reconcile lookup payment échoué', {
      refundId,
      paymentId,
      error: paymentError.message,
    });
    return;
  }

  const payment = paymentRow as { reservation_id?: string | null; mission_id?: string | null } | null;
  const missionId = refund?.mission_id ?? payment?.mission_id ?? null;
  if (missionId) {
    try {
      await reconcileMissionRefundState(missionId);
    } catch (err) {
      console.warn('[refund] reconcile mission échoué', {
        refundId,
        missionId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  const reservationId = payment?.reservation_id ?? null;
  if (!reservationId) return;

  try {
    await reconcileReservationRefundState(reservationId);
  } catch (err) {
    console.warn('[refund] reconcile réservation échoué', {
      refundId,
      reservationId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function requestPaymentRefund(
  input: RequestPaymentRefundInput,
): Promise<RefundOutcome> {
  const payment = await fetchPaymentById(input.paymentId);
  if (!payment || payment.status !== 'succeeded') {
    return { requested: false, status: null, refundId: null, reason: 'not_paid' };
  }

  const remaining = payment.amount - (await alreadyRefundedAmount(payment.id));
  if (remaining <= 0) {
    return { requested: false, status: 'succeeded', refundId: null, reason: 'already_refunded' };
  }

  const requestedAmount =
    input.amount === undefined
      ? remaining
      : Math.min(Math.max(Math.trunc(input.amount), 0), remaining);
  if (requestedAmount <= 0) {
    return { requested: false, status: 'succeeded', refundId: null, reason: 'already_refunded' };
  }

  // Motif normalisé : texte libre fourni, sinon le libellé par défaut de la
  // raison (pawaPay ne peut pas recevoir le motif — champ `reason` rejeté par
  // son API — donc on le garde exploitable en base).
  const details = input.reasonDetails?.trim() || REASON_DETAILS[input.reason];

  // Retenue d'annulation : quand c'est le CLIENT qui annule, 3 % sont retenus
  // et partagés moitié-moitié entre la plateforme et le gérant ; le client
  // reçoit 97 %. Un refus ou une annulation du gérant n'est pas pénalisé.
  // Sur une annulation, la commission habituelle (5/10/15 %) n'est pas
  // prélevée : elle ne s'applique qu'aux séjours réellement effectués.
  const cancellation =
    input.applyCancellationFee ?? CANCELLATION_REFUND_REASONS.has(input.reason);
  const fees = cancellation
    ? splitCancellationFee(requestedAmount)
    : { platformFee: 0, gerantFee: 0, clientAmount: requestedAmount };
  const { platformFee, gerantFee } = fees;
  let { clientAmount } = fees;
  const reservationId = input.reservationId ?? payment.reservation_id ?? null;
  const missionId = input.missionId ?? payment.mission_id ?? null;

  if (clientAmount <= 0) {
    return { requested: false, status: null, refundId: null, reason: 'already_refunded' };
  }

  // CinetPay (API de transfert) n'accepte que des montants multiples de 5.
  // On arrondit AVANT la RPC pour que `payment_refunds.amount` — et donc
  // `alreadyRefundedAmount`, la réservation et la réconciliation — porte sur
  // le montant réellement envoyé. Le reliquat (0 à 4 unités) est absorbé par
  // la plateforme : le client n'est jamais surpayé. Si l'arrondi passe sous le
  // minimum du marché (ou marché sans transfert : NE/CG/GA), le montant est
  // laissé tel quel : `processCinetpayRefund` lèvera `PAYOUT_AMOUNT_INVALID`
  // et la ligne partira en `manual_required`.
  if (payment.provider === 'cinetpay') {
    clientAmount = await snapCinetpayRefundAmount(
      payment,
      clientAmount,
      reservationId,
      missionId,
    );
  }

  const { data, error } = await dbAdmin.rpc('payment_request_refund', {
    p_payment_id: payment.id,
    p_amount: clientAmount,
    p_reason: input.reason,
    p_requested_by: input.requestedBy,
    p_reason_details: details.slice(0, 500),
    p_policy_snapshot: {
      source: 'payment_policies',
      commission_percent: 0,
      deposit_percent: 100,
    },
    p_platform_fee: platformFee,
    p_gerant_fee: gerantFee,
  });

  if (error) {
    const miss = rpcMiss(error);
    if (miss) return { requested: false, status: null, refundId: null, reason: miss };
    throw new PaymentServiceError(
      'PAYMENT_REFUND_FAILED',
      `Remboursement impossible : ${error.message ?? 'erreur inconnue'}`,
      500,
    );
  }

  const row = (Array.isArray(data) ? data[0] : data) as
    | { refund_id?: string }
    | undefined;
  const refundId = row?.refund_id ?? null;
  if (!refundId) {
    throw new PaymentServiceError(
      'PAYMENT_REFUND_FAILED',
      'Remboursement enregistré sans identifiant.',
      500,
    );
  }

  if (payment.provider === 'cinetpay') {
    // Utilise l'API de transfert CinetPay pour les remboursements
    return await processCinetpayRefund(payment, clientAmount, details, refundId, {
      reservationId,
      missionId,
      platformFee,
      gerantFee,
      cancellation,
    });
  }

  if (!payment.provider_payment_id) {
    await updateRefund(refundId, {
      status: 'manual_required',
      provider_status: 'missing_payment_id',
    });
    return {
      requested: true,
      status: 'manual_required',
      refundId,
      reason: 'no_provider_payment',
    };
  }

  try {
    const client = new PawapayClient(await resolvePawapayConfig());
    const refundUuid = createRefundId();

    // Persisté AVANT l'appel : un callback peut arriver avant la réponse HTTP.
    // Sans cela, `applyRefundCallback` ne trouvait aucune ligne et l'événement
    // était perdu silencieusement.
    const { error: persistError } = await dbAdmin
      .from('payment_refunds')
      .update({
        provider_refund_id: refundUuid,
        status: 'processing',
        provider_status: 'INITIATED',
        updated_at: new Date().toISOString(),
      })
      .eq('id', refundId);
    if (persistError) {
      throw new PaymentServiceError(
        'PAYMENT_REFUND_FAILED',
        `Impossible de réserver le remboursement pawaPay : ${persistError.message}`,
        500,
        { refundId },
      );
    }

    const response = await client.createRefund({
      refundId: refundUuid,
      depositId: payment.provider_payment_id,
      // Le client reçoit le montant net de frais d'annulation.
      amount: clientAmount.toFixed(0),
      // pawaPay exige `currency` dès qu'un `amount` est fourni.
      currency: payment.currency as PawapayCurrency,
    });

    await updateRefund(refundId, {
      status: 'processing',
      provider_refund_id: refundUuid,
      provider_status: response.status ?? 'ACCEPTED',
    });

    // La part du gérant lui est reversée immédiatement via un payout dédié.
    // Elle n'est créée QUE sur le chemin de succès : si le prestataire refuse
    // (4xx), `payment_cancel_refund` annule la retenue et aucun payout ne part.
    if (cancellation && gerantFee > 0) {
      if (!reservationId || !payment.gerant_clerk_user_id) {
        console.warn('[refund] part gérant non reversée : cible inconnue', {
          refundId,
          reservationId,
          missionId,
        });
      } else {
        try {
          await scheduleCancellationFeePayout({
            refundId,
            reservationId,
            paymentId: payment.id,
            gerantClerkUserId: payment.gerant_clerk_user_id,
            market: payment.market as Parameters<typeof scheduleCancellationFeePayout>[0]['market'],
            currency: payment.currency,
            amount: gerantFee,
          });
        } catch (payoutError) {
          // Le remboursement client a réussi : un échec du payout gérant ne doit
          // pas le faire échouer. La ligne sera reprise par la réconciliation.
          console.error('[refund] payout part gérant impossible :', payoutError);
        }
      }
    }

    return {
      requested: true,
      status: 'processing',
      refundId,
      platformFee,
      gerantFee,
      clientAmount,
    };
  } catch (error) {
    const definitive =
      error instanceof PawapayConfigError ||
      (error instanceof PawapayApiError &&
        error.statusCode !== null &&
        error.statusCode >= 400 &&
        error.statusCode < 500 &&
        error.statusCode !== 408);

    if (!definitive) {
      await updateRefund(refundId, {
        status: 'processing',
        provider_status: 'unconfirmed',
      });
      return {
        requested: true,
        status: 'processing',
        refundId,
        details: error instanceof Error ? error.message : String(error),
      };
    }

    const { error: cancelError } = await dbAdmin.rpc('payment_cancel_refund', {
      p_refund_id: refundId,
    });
    if (cancelError) {
      console.error('[refund] compensation impossible:', cancelError.message);
    } else {
      await updateRefund(refundId, {
        status: 'failed',
        provider_status: 'REJECTED',
      });
      try {
        await cancelCancellationFeePayout(refundId, 'provider_refused');
      } catch (payoutError) {
        console.error('[refund] annulation payout part gérant impossible :', payoutError);
      }
    }

    return {
      requested: true,
      status: 'failed',
      refundId,
      reason: 'provider_refused',
      details: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Remboursement d'une réservation chambre : résout le paiement puis délègue
 * au service générique. Conserve l'idempotence portée par
 * `reservations.payment_status`.
 */
export async function requestReservationRefund(input: {
  reservationId: string;
  reason: RefundReason;
  requestedBy: string;
  reasonDetails?: string | null;
  /** Montant partiel optionnel (borné au restant par `requestPaymentRefund`). */
  amount?: number;
}): Promise<RefundOutcome> {
  const reservation = await fetchReservation(input.reservationId);
  if (!reservation) {
    throw new PaymentServiceError('PAYMENT_NOT_FOUND', 'Réservation introuvable.', 404);
  }
  if (reservation.payment_status === 'refunded') {
    return { requested: false, status: 'succeeded', refundId: null, reason: 'already_refunded' };
  }

  const payment = await fetchRefundablePayment(reservation);
  if (!payment || payment.status !== 'succeeded') {
    return { requested: false, status: null, refundId: null, reason: 'not_paid' };
  }

  return requestPaymentRefund({
    paymentId: payment.id,
    amount: input.amount,
    reason: input.reason,
    requestedBy: input.requestedBy,
    reasonDetails: input.reasonDetails,
    reservationId: reservation.id,
    applyCancellationFee: CANCELLATION_REFUND_REASONS.has(input.reason),
  });
}

async function findRefundByProviderId(
  providerRefundId: string,
): Promise<{ id: string; status: string } | null> {
  const { data, error } = await dbAdmin
    .from('payment_refunds')
    .select('id, status')
    .eq('provider_refund_id', providerRefundId)
    .maybeSingle();

  if (error) throw error;
  return (data as { id: string; status: string } | null) ?? null;
}

/**
 * Statuts provider d'un remboursement pawaPay.
 *
 * `ACCEPTED` couvre aussi les valeurs inconnues : un statut non reconnu ne doit
 * jamais clore un remboursement (on le laisse en vol).
 */
export type RefundProviderStatus = 'COMPLETED' | 'REJECTED' | 'FAILED' | 'ACCEPTED';

/**
 * Applique un statut provider à une ligne `payment_refunds` et aligne la
 * réservation. Partagé par le webhook pawaPay et par la relance manuelle admin.
 */
export async function applyRefundProviderStatus(
  paymentRefundId: string,
  providerStatus: RefundProviderStatus,
  providerRefundId?: string | null,
): Promise<void> {
  const providerIdPatch =
    typeof providerRefundId === 'string' && providerRefundId.trim()
      ? { provider_refund_id: providerRefundId }
      : {};

  switch (providerStatus) {
    case 'COMPLETED': {
      await updateRefund(paymentRefundId, {
        ...providerIdPatch,
        status: 'succeeded',
        provider_status: providerStatus,
        completed_at: new Date().toISOString(),
      });
      await reconcileFromRefundId(paymentRefundId);
      return;
    }

    case 'REJECTED':
    case 'FAILED': {
      // Un remboursement refusé/échoué libère la réserve : sans
      // `payment_cancel_refund`, la réservation/mission resterait marquée
      // remboursée alors que l'argent n'est jamais reparti.
      const { error } = await dbAdmin.rpc('payment_cancel_refund', {
        p_refund_id: paymentRefundId,
      });
      if (error) throw error;
      await updateRefund(paymentRefundId, {
        ...providerIdPatch,
        status: 'failed',
        provider_status: providerStatus,
      });
      // Le remboursement client n'a pas eu lieu : la part gérant de la
      // retenue d'annulation ne doit pas être versée.
      await cancelCancellationFeePayout(paymentRefundId, providerStatus);
      await reconcileFromRefundId(paymentRefundId);
      return;
    }

    case 'ACCEPTED':
    default: {
      await updateRefund(paymentRefundId, {
        ...providerIdPatch,
        status: 'processing',
        provider_status: providerStatus,
      });
    }
  }
}

/**
 * Applique un webhook de remboursement pawaPay.
 */
export async function applyPawapayRefundEvent(
  event: PawapayWebhookEvent,
): Promise<{ handled: boolean; reason?: string }> {
  if (event.kind !== 'refund') {
    return { handled: false, reason: 'not_a_refund_event' };
  }

  const refundId = event.data.refundId;
  if (!refundId) return { handled: false, reason: 'missing_refund_id' };

  const refund = await findRefundByProviderId(refundId);
  if (!refund) return { handled: false, reason: 'refund_not_found' };

  if (refund.status === 'succeeded') return { handled: true };

  await applyRefundProviderStatus(
    refund.id,
    (event.data.status ?? 'ACCEPTED') as RefundProviderStatus,
  );
  return { handled: true };
}

/** Délai minimal avant de relire un remboursement CinetPay en vol. */
export const REFUND_RECONCILE_MIN_AGE_MS = 10 * 60 * 1000;
export const REFUND_RECONCILE_BATCH_SIZE = 50;

export interface CinetpayRefundCheck {
  readonly outcome: 'succeeded' | 'failed' | 'processing' | 'not_found';
  readonly treatmentStatus: string | null;
  readonly providerTransferId: string | null;
}

/**
 * Relit l'état réel d'un remboursement chez CinetPay.
 *
 * `provider_refund_id` peut être l'identifiant CinetPay (après réponse) ou
 * notre `client_transaction_id` (préfixe REF-, réponse perdue) : on interroge
 * avec le bon paramètre.
 */
export async function checkCinetpayRefundTransfer(
  providerRefundId: string,
  client?: CinetpayTransferClient,
): Promise<CinetpayRefundCheck> {
  const transferClient =
    client ?? new CinetpayTransferClient(await resolveCinetpayTransferConfig());
  const isClientTransactionId = providerRefundId.startsWith('REF-');

  let checkResponse: CinetpayTransferCheckResponse;
  try {
    checkResponse = await transferClient.checkTransfer(
      isClientTransactionId
        ? { client_transaction_id: providerRefundId }
        : { transaction_id: providerRefundId },
    );
  } catch (error) {
    if (isCinetpayTransferNotFoundError(error)) {
      return { outcome: 'not_found', treatmentStatus: null, providerTransferId: null };
    }
    throw error;
  }

  const treatmentStatus = extractTransferStatus(checkResponse);
  const mapped = treatmentStatus ? mapCinetpayTransferStatus(treatmentStatus) : null;
  const transferData = checkResponse.data?.[0];
  return {
    outcome:
      mapped === 'succeeded'
        ? 'succeeded'
        : mapped === 'failed'
          ? 'failed'
          : 'processing',
    treatmentStatus,
    providerTransferId: transferData?.transaction_id ?? null,
  };
}

export interface ReconcileCinetpayRefundsResult {
  readonly skipped: boolean;
  readonly checked: number;
  readonly updated: number;
}

interface ReconcileRefundRow {
  id: string;
  payment_id: string;
  provider_refund_id: string | null;
}

/**
 * Clôt les remboursements CinetPay restés `processing` (webhook perdu ou
 * réponse d'envoi perdue). Les lignes sans `provider_refund_id` sont prises en
 * charge par le job de reprise (`retryFailedRefunds`).
 */
export async function reconcileProcessingCinetpayRefunds(
  now: Date = new Date(),
): Promise<ReconcileCinetpayRefundsResult> {
  const cutoff = new Date(now.getTime() - REFUND_RECONCILE_MIN_AGE_MS).toISOString();
  const { data, error } = await dbAdmin
    .from('payment_refunds')
    .select('id, payment_id, provider_refund_id')
    .eq('status', 'processing')
    .not('provider_refund_id', 'is', null)
    .lt('updated_at', cutoff)
    .order('updated_at', { ascending: true })
    .limit(REFUND_RECONCILE_BATCH_SIZE);
  if (error) throw error;

  const rows = ((data as ReconcileRefundRow[] | null) ?? []).filter(
    (row) => typeof row.provider_refund_id === 'string' && row.provider_refund_id.trim().length > 0,
  );
  if (rows.length === 0) return { skipped: false, checked: 0, updated: 0 };

  // Le provider est porté par `payments` (pas d'embed PostgREST).
  const paymentIds = [...new Set(rows.map((row) => row.payment_id).filter(Boolean))];
  const { data: paymentData, error: paymentError } = await dbAdmin
    .from('payments')
    .select('id, provider')
    .in('id', paymentIds);
  if (paymentError) throw paymentError;

  const providerByPayment = new Map<string, string>();
  for (const payment of (paymentData as { id: string; provider: string | null }[] | null) ?? []) {
    providerByPayment.set(payment.id, String(payment.provider ?? '').toLowerCase());
  }
  const cinetpayRows = rows.filter(
    (row) => providerByPayment.get(row.payment_id) === 'cinetpay',
  );
  if (cinetpayRows.length === 0) return { skipped: false, checked: 0, updated: 0 };

  let client: CinetpayTransferClient;
  try {
    client = new CinetpayTransferClient(await resolveCinetpayTransferConfig());
  } catch (err) {
    if (err instanceof CinetpayTransferConfigError) {
      return { skipped: true, checked: 0, updated: 0 };
    }
    throw err;
  }

  let updated = 0;
  for (const refund of cinetpayRows) {
    const providerRefundId = refund.provider_refund_id as string;
    try {
      const check = await checkCinetpayRefundTransfer(providerRefundId, client);

      if (check.outcome === 'succeeded') {
        await applyRefundProviderStatus(refund.id, 'COMPLETED', check.providerTransferId);
        updated += 1;
      } else if (check.outcome === 'failed' || check.outcome === 'not_found') {
        // Refusé ou inconnu chez CinetPay : l'argent n'est pas parti, on
        // libère la réserve pour que la reprise puisse relancer.
        await applyRefundProviderStatus(refund.id, 'REJECTED', check.providerTransferId);
        updated += 1;
      } else {
        await updateRefund(refund.id, {
          ...(check.providerTransferId &&
          check.providerTransferId !== providerRefundId
            ? { provider_refund_id: check.providerTransferId }
            : {}),
          ...(check.treatmentStatus ? { provider_status: check.treatmentStatus } : {}),
        });
        updated += 1;
      }
    } catch (err) {
      console.error(
        '[refund:reconcile:cinetpay]',
        refund.id,
        err instanceof Error ? err.message : err,
      );
      // Heartbeat best-effort : évite de re-sélectionner la ligne à chaque tour.
      try {
        await updateRefund(refund.id, {});
      } catch {
        // ignore
      }
    }
  }

  return { skipped: false, checked: cinetpayRows.length, updated };
}
