/**
 * Remboursement d'une course de taxi (P0.1).
 *
 * Une mission taxi peut être payée puis annulée (chauffeur, client, plateforme)
 * ou expirée avant que le webhook de paiement n'arrive. Ce service résout le
 * paiement réussi de la mission et délègue la mécanique financière au service
 * générique `requestPaymentRefund` (RPC verrouillée + provider), puis reflète
 * l'état sur `missions.refund_status` / `refunded_amount` / `refunded_at`.
 */

import { dbAdmin } from '../config/db';
import { pool } from '../db/pool';
import { PaymentServiceError } from '../payments/errors';
import {
  requestPaymentRefund,
  type RefundOutcome,
  type RefundReason,
} from '../payments/service/refund';

export type TaxiRefundState =
  | 'none'
  | 'requested'
  | 'processing'
  | 'succeeded'
  | 'failed'
  | 'manual_required';

export interface TaxiRefundSummary {
  readonly state: TaxiRefundState;
  readonly reason?: string;
  readonly refundId?: string | null;
  readonly clientAmount?: number;
  readonly platformFee?: number;
  readonly gerantFee?: number;
}

interface TaxiMissionRefundRow {
  id: string;
  client_id: string;
  status: string;
  is_paid: boolean | null;
  payment_reference: string | null;
  price: number | string | null;
  refund_status: string | null;
  refunded_amount: number | string | null;
}

interface TaxiPaymentRef {
  id: string;
  status: string;
  mission_id?: string | null;
}

/** Traduit le résultat du service générique en état exploitable par l'API. */
export function summarizeTaxiRefund(outcome: RefundOutcome): TaxiRefundSummary {
  if (outcome.requested) {
    return {
      state: (outcome.status ?? 'requested') as TaxiRefundState,
      ...(outcome.reason ? { reason: outcome.reason } : {}),
      refundId: outcome.refundId,
      ...(outcome.clientAmount !== undefined ? { clientAmount: outcome.clientAmount } : {}),
      ...(outcome.platformFee !== undefined ? { platformFee: outcome.platformFee } : {}),
      ...(outcome.gerantFee !== undefined ? { gerantFee: outcome.gerantFee } : {}),
    };
  }
  if (outcome.reason === 'already_refunded' || outcome.reason === 'not_paid') {
    return {
      state: outcome.reason === 'already_refunded' ? 'succeeded' : 'none',
      reason: outcome.reason,
      refundId: outcome.refundId,
    };
  }
  return { state: 'none', ...(outcome.reason ? { reason: outcome.reason } : {}) };
}

async function findMissionPayment(
  mission: Pick<TaxiMissionRefundRow, 'id' | 'payment_reference'>,
): Promise<TaxiPaymentRef | null> {
  if (mission.payment_reference) {
    const { data, error } = await dbAdmin
      .from('payments')
      .select('id, status, mission_id')
      .eq('reference', mission.payment_reference)
      .maybeSingle();
    if (error) throw error;
    const payment = data as TaxiPaymentRef | null;
    if (payment?.status === 'succeeded') return payment;
  }

  const { data, error } = await dbAdmin
    .from('payments')
    .select('id, status, mission_id')
    .eq('mission_id', mission.id)
    .eq('status', 'succeeded')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return (data as TaxiPaymentRef | null) ?? null;
}

/**
 * Demande le remboursement du paiement réussi d'une mission taxi.
 *
 * Idempotent : un appel répété (rejeu webhook, double clic, reprise job) ne
 * peut pas rembourser deux fois grâce au plafond SQL de `payment_request_refund`
 * et au statut `refund_status` porté par la mission.
 */
export async function requestTaxiMissionRefund(
  missionId: string,
  input: {
    reason: RefundReason;
    requestedBy: string;
    reasonDetails?: string | null;
    amount?: number;
  },
): Promise<RefundOutcome> {
  const missionResult = await pool.query(
    `SELECT id, client_id, status, is_paid, payment_reference, price, refund_status, refunded_amount
       FROM missions
      WHERE id = $1
      LIMIT 1`,
    [missionId],
  );
  const mission = missionResult.rows[0] as TaxiMissionRefundRow | undefined;
  if (!mission) {
    throw new PaymentServiceError('PAYMENT_NOT_FOUND', 'Mission introuvable.', 404);
  }

  if (mission.refund_status === 'succeeded') {
    return { requested: false, status: 'succeeded', refundId: null, reason: 'already_refunded' };
  }

  const payment = await findMissionPayment(mission);
  if (!payment || payment.status !== 'succeeded') {
    return { requested: false, status: null, refundId: null, reason: 'not_paid' };
  }

  // Les paiements taxi antérieurs à P0.1 n'ont pas forcément `mission_id` :
  // on le rattache avant la RPC, qui le recopie sur la ligne de remboursement.
  if (!payment.mission_id) {
    const { error: linkError } = await dbAdmin
      .from('payments')
      .update({ mission_id: mission.id })
      .eq('id', payment.id);
    if (linkError) throw linkError;
  }

  const outcome = await requestPaymentRefund({
    paymentId: payment.id,
    amount: input.amount,
    reason: input.reason,
    requestedBy: input.requestedBy,
    reasonDetails: input.reasonDetails,
    missionId: mission.id,
    reservationId: null,
    // Politique taxi : aucun frais de dossier sur annulation pour l'instant.
    applyCancellationFee: false,
  });

  if (outcome.requested) {
    try {
      await pool.query(
        `UPDATE missions
            SET refund_status = $2,
                refunded_at = COALESCE(refunded_at, now()),
                updated_at = now()
          WHERE id = $1`,
        [mission.id, outcome.status ?? 'requested'],
      );
    } catch (err) {
      console.warn('[taxi-refund] impossible de mettre à jour la mission', {
        missionId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return outcome;
}
