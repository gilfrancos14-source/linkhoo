/**
 * Reprise automatique des remboursements échoués (P0.5).
 *
 * Scanne les remboursements `failed` / `manual_required` éligibles et relance
 * une demande via le service générique (réservation chambre ou mission taxi).
 * Les tentatives sont plafonnées : au-delà de 5 échecs, la ligne bascule en
 * `manual_required` et une alerte est journalisée pour le back-office.
 *
 * Sécurité :
 *   - une ligne `succeeded` n'est jamais relancée (filtre SQL + vérification) ;
 *   - un remboursement `manual_required` est d'abord libéré via
 *     `payment_cancel_refund` (comme la relance admin) avant la nouvelle demande ;
 *   - une panne / erreur technique incrémente la tentative et planifie un
 *     backoff (10 min, 30 min, 2 h, 6 h) sans bloquer les autres lignes.
 */

import { dbAdmin } from '../../config/db';
import {
  requestReservationRefund,
  type RefundOutcome,
  type RefundReason,
} from '../service/refund';
import { requestTaxiMissionRefund } from '../../services/taxiRefund';
import { logAdminAction } from '../../utils/adminAudit';

export const REFUND_RETRY_MAX_ATTEMPTS = 5;
export const REFUND_RETRY_BATCH_SIZE = 50;
export const REFUND_RETRY_BASE_GRACE_MS = 10 * 60 * 1000;

/** Backoff appliqué après le 1er, 2e, 3e, 4e échec. */
export const REFUND_RETRY_BACKOFF_MS = [
  10 * 60 * 1000,
  30 * 60 * 1000,
  2 * 60 * 60 * 1000,
  6 * 60 * 60 * 1000,
] as const;

export function retryDelayMs(attemptNumber: number): number {
  const index = Math.min(
    Math.max(attemptNumber - 1, 0),
    REFUND_RETRY_BACKOFF_MS.length - 1,
  );
  return REFUND_RETRY_BACKOFF_MS[index];
}

interface RetryRefundRow {
  id: string;
  payment_id: string;
  reservation_id: string | null;
  mission_id: string | null;
  reason: string | null;
  reason_details: string | null;
  status: string;
  attempts: number | string | null;
  next_retry_at: string | null;
  policy_snapshot: Record<string, unknown> | null;
  provider_refund_id?: string | null;
}

export interface RetryFailedRefundsResult {
  readonly checked: number;
  readonly retried: number;
  readonly failed: number;
  readonly escalated: number;
  readonly skipped: boolean;
}

const REFUND_REASONS: readonly RefundReason[] = [
  'client_cancellation',
  'gerant_refusal',
  'gerant_cancellation',
  'auto_expiry',
  'platform_cancellation',
  'dispute',
  'goodwill',
  'other',
];

function normalizeRefundReason(value: string | null): RefundReason {
  return REFUND_REASONS.includes(value as RefundReason) ? (value as RefundReason) : 'other';
}

interface RetryMeta {
  readonly attempts: number;
  readonly last_attempt_at: string;
  readonly next_retry_at: string | null;
  readonly last_error?: string;
}

function buildPolicySnapshot(
  snapshot: Record<string, unknown> | null,
  retry: RetryMeta,
): Record<string, unknown> {
  return {
    ...(snapshot && typeof snapshot === 'object' ? snapshot : {}),
    retry,
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function alertExhausted(refundId: string, attempts: number, reason: string, target: {
  reservationId?: string | null;
  missionId?: string | null;
}): void {
  console.error(
    `[payments:retry-refunds] ALERTE remboursement ${refundId} : ${attempts} tentatives échouées (${reason})`,
    target,
  );
  logAdminAction({
    action: `refund.retry_exhausted:${refundId}`,
    path: target.missionId
      ? `taxi:${target.missionId}`
      : `reservation:${target.reservationId ?? 'unknown'}`,
  });
}

export async function retryFailedRefunds(
  now: Date = new Date(),
): Promise<RetryFailedRefundsResult> {
  const nowIso = now.toISOString();
  const updatedCutoff = new Date(now.getTime() - REFUND_RETRY_BASE_GRACE_MS).toISOString();

  // Les remboursements restés `processing` SANS identifiant provider (crash
  // entre la réservation et l'envoi) sont aussi repris. Ceux qui ont un
  // identifiant provider restent du ressort de la réconciliation / du webhook.
  const dueFilter = `next_retry_at.is.null,next_retry_at.lte.${nowIso}`;
  const { data, error } = await dbAdmin
    .from('payment_refunds')
    .select(
      'id, payment_id, reservation_id, mission_id, reason, reason_details, status, attempts, next_retry_at, policy_snapshot, provider_refund_id',
    )
    .in('status', ['failed', 'manual_required', 'processing'])
    .lt('updated_at', updatedCutoff)
    .lt('attempts', REFUND_RETRY_MAX_ATTEMPTS)
    .or(dueFilter)
    .order('updated_at', { ascending: true })
    .limit(REFUND_RETRY_BATCH_SIZE);
  if (error) throw error;

  const rows = (data as RetryRefundRow[] | null) ?? [];
  let retried = 0;
  let failed = 0;
  let escalated = 0;

  for (const row of rows) {
    if (row.status === 'succeeded') continue; // défensif : jamais retenter un succès
    // Un remboursement `processing` avec identifiant provider est en vol :
    // la réconciliation ou le webhook le clôt, jamais une nouvelle demande.
    if (row.status === 'processing' && row.provider_refund_id) continue;

    const attempts = Number(row.attempts ?? 0);
    if (attempts >= REFUND_RETRY_MAX_ATTEMPTS) continue;

    // Respect du backoff même si le filtrage SQL n'a pas pu être appliqué
    // (mock de test, lecture permissive) : une échéance future est ignorée.
    if (row.next_retry_at && new Date(row.next_retry_at).getTime() > now.getTime()) {
      continue;
    }

    const newAttempts = attempts + 1;
    const reason = normalizeRefundReason(row.reason);
    const reasonDetails = row.reason_details ?? undefined;
    const target = {
      reservationId: row.reservation_id,
      missionId: row.mission_id,
    };

    // Libérer l'ancien remboursement (manuel ou bloqué sans identifiant
    // provider) avant d'en demander un nouveau.
    if (row.status === 'manual_required' || row.status === 'processing') {
      const { error: cancelError } = await dbAdmin.rpc('payment_cancel_refund', {
        p_refund_id: row.id,
      });
      if (cancelError && !cancelError.message?.includes('REFUND_ALREADY_COMPLETED')) {
        const message = cancelError.message ?? 'payment_cancel_refund failed';
        const nextRetryAt =
          newAttempts >= REFUND_RETRY_MAX_ATTEMPTS
            ? null
            : new Date(now.getTime() + retryDelayMs(newAttempts)).toISOString();

        if (newAttempts >= REFUND_RETRY_MAX_ATTEMPTS) {
          await dbAdmin
            .from('payment_refunds')
            .update({
              status: 'manual_required',
              provider_status: 'retry_exhausted',
              attempts: newAttempts,
              next_retry_at: null,
              updated_at: nowIso,
              policy_snapshot: buildPolicySnapshot(row.policy_snapshot, {
                attempts: newAttempts,
                last_attempt_at: nowIso,
                next_retry_at: null,
                last_error: message.slice(0, 300),
              }),
            })
            .eq('id', row.id);
          alertExhausted(row.id, newAttempts, message, target);
          escalated += 1;
        } else {
          await dbAdmin
            .from('payment_refunds')
            .update({
              attempts: newAttempts,
              next_retry_at: nextRetryAt,
              updated_at: nowIso,
              policy_snapshot: buildPolicySnapshot(row.policy_snapshot, {
                attempts: newAttempts,
                last_attempt_at: nowIso,
                next_retry_at: nextRetryAt,
                last_error: message.slice(0, 300),
              }),
            })
            .eq('id', row.id);
          failed += 1;
        }
        continue;
      }
    }

    let outcome: RefundOutcome | null = null;
    let attemptError: string | null = null;
    try {
      if (row.mission_id && !row.reservation_id) {
        outcome = await requestTaxiMissionRefund(row.mission_id, {
          reason,
          reasonDetails,
          requestedBy: 'job:retry_failed_refunds',
        });
      } else if (row.reservation_id) {
        outcome = await requestReservationRefund({
          reservationId: row.reservation_id,
          reason,
          reasonDetails,
          requestedBy: 'job:retry_failed_refunds',
        });
      } else {
        attemptError = 'missing_target';
      }
    } catch (err) {
      attemptError = errorMessage(err);
    }

    if (attemptError || !outcome) {
      const message = attemptError ?? 'empty_outcome';
      const nextRetryAt =
        newAttempts >= REFUND_RETRY_MAX_ATTEMPTS
          ? null
          : new Date(now.getTime() + retryDelayMs(newAttempts)).toISOString();

      if (newAttempts >= REFUND_RETRY_MAX_ATTEMPTS) {
        await dbAdmin
          .from('payment_refunds')
          .update({
            status: 'manual_required',
            provider_status: 'retry_exhausted',
            attempts: newAttempts,
            next_retry_at: null,
            updated_at: nowIso,
            policy_snapshot: buildPolicySnapshot(row.policy_snapshot, {
              attempts: newAttempts,
              last_attempt_at: nowIso,
              next_retry_at: null,
              last_error: message.slice(0, 300),
            }),
          })
          .eq('id', row.id);
        alertExhausted(row.id, newAttempts, message, target);
        escalated += 1;
      } else {
        await dbAdmin
          .from('payment_refunds')
          .update({
            attempts: newAttempts,
            next_retry_at: nextRetryAt,
            updated_at: nowIso,
            policy_snapshot: buildPolicySnapshot(row.policy_snapshot, {
              attempts: newAttempts,
              last_attempt_at: nowIso,
              next_retry_at: nextRetryAt,
              last_error: message.slice(0, 300),
            }),
          })
          .eq('id', row.id);
        failed += 1;
      }
      continue;
    }

    const refundId = outcome.refundId ?? null;
    const alreadyRefunded = outcome.reason === 'already_refunded';
    const outcomeFailed = outcome.status === 'failed' || outcome.status === 'manual_required';
    const exhausted = newAttempts >= REFUND_RETRY_MAX_ATTEMPTS;

    if (refundId || alreadyRefunded) {
      // Ancienne ligne remplacée par la nouvelle demande (ou déjà remboursée).
      await dbAdmin
        .from('payment_refunds')
        .update({
          status: 'canceled',
          provider_status: 'superseded_by_retry',
          attempts: newAttempts,
          next_retry_at: null,
          updated_at: nowIso,
          policy_snapshot: buildPolicySnapshot(row.policy_snapshot, {
            attempts: newAttempts,
            last_attempt_at: nowIso,
            next_retry_at: null,
            ...(outcome.details
              ? { last_error: outcome.details.slice(0, 300) }
              : {}),
          }),
        })
        .eq('id', row.id);

      if (refundId && outcomeFailed) {
        const lastError = outcome.details ?? outcome.reason ?? outcome.status ?? 'refund_failed';
        const nextRetryAt = exhausted
          ? null
          : new Date(now.getTime() + retryDelayMs(newAttempts)).toISOString();
        if (exhausted) {
          await dbAdmin
            .from('payment_refunds')
            .update({
              status: 'manual_required',
              provider_status: 'retry_exhausted',
              attempts: newAttempts,
              next_retry_at: null,
              updated_at: nowIso,
              policy_snapshot: buildPolicySnapshot(null, {
                attempts: newAttempts,
                last_attempt_at: nowIso,
                next_retry_at: null,
                last_error: lastError.slice(0, 300),
              }),
            })
            .eq('id', refundId);
          alertExhausted(refundId, newAttempts, lastError, target);
          escalated += 1;
        } else {
          await dbAdmin
            .from('payment_refunds')
            .update({
              attempts: newAttempts,
              next_retry_at: nextRetryAt,
              updated_at: nowIso,
              policy_snapshot: buildPolicySnapshot(null, {
                attempts: newAttempts,
                last_attempt_at: nowIso,
                next_retry_at: nextRetryAt,
                last_error: lastError.slice(0, 300),
              }),
            })
            .eq('id', refundId);
          failed += 1;
        }
      }

      retried += 1;
      continue;
    }

    // Aucune nouvelle demande créée (ex. paiement non payable) : programmer
    // une nouvelle tentative sur la même ligne ou escalader.
    const lastError = outcome.reason ?? outcome.details ?? outcome.status ?? 'not_requested';
    const nextRetryAt = exhausted
      ? null
      : new Date(now.getTime() + retryDelayMs(newAttempts)).toISOString();
    if (exhausted) {
      await dbAdmin
        .from('payment_refunds')
        .update({
          status: 'manual_required',
          provider_status: 'retry_exhausted',
          attempts: newAttempts,
          next_retry_at: null,
          updated_at: nowIso,
          policy_snapshot: buildPolicySnapshot(row.policy_snapshot, {
            attempts: newAttempts,
            last_attempt_at: nowIso,
            next_retry_at: null,
            last_error: lastError.slice(0, 300),
          }),
        })
        .eq('id', row.id);
      alertExhausted(row.id, newAttempts, lastError, target);
      escalated += 1;
    } else {
      await dbAdmin
        .from('payment_refunds')
        .update({
          attempts: newAttempts,
          next_retry_at: nextRetryAt,
          updated_at: nowIso,
          policy_snapshot: buildPolicySnapshot(row.policy_snapshot, {
            attempts: newAttempts,
            last_attempt_at: nowIso,
            next_retry_at: nextRetryAt,
            last_error: lastError.slice(0, 300),
          }),
        })
        .eq('id', row.id);
      failed += 1;
    }
  }

  return { checked: rows.length, retried, failed, escalated, skipped: false };
}
