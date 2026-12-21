/**
 * Application métier d'un événement webhook pawaPay.
 *
 * Le webhook est le chemin NOMINAL : il arrive avant ou après le retour
 * navigateur, parfois plusieurs fois, parfois dans le désordre. Toutes les
 * transitions sont donc idempotentes et ne rétrogradent jamais un paiement
 * réussi.
 */

import { dbAdmin } from '../../config/db';
import { premiumDaysFromMetadata } from '../premiumPlans';
import { processPawapayWebhook } from '../pawapay/webhooks';
import { logger } from '../../lib/logger';
import { notifyClientWebhookPayment } from '../../services/clientNotifications';
import { sendNotification } from '../../services/notifications';
import { requestTaxiMissionRefund } from '../../services/taxiRefund';
import { computeTaxiEarning } from '../taxiCommission';

export interface ApplyEventResult {
  readonly handled: boolean;
  readonly reason?: string;
}

/** Statuts d'un paiement encore ouvert (non terminal). */
export const OPEN_PAYMENT_STATUSES = ['created', 'pending', 'requires_action'] as const;

export type OpenPaymentStatus = (typeof OPEN_PAYMENT_STATUSES)[number];

export type NonTerminalStatus = 'pending' | 'requires_action' | 'failed' | 'canceled' | 'expired';

export async function setPaymentStatusIfOpen(
  reference: string,
  status: NonTerminalStatus,
): Promise<void> {
  const { error } = await dbAdmin
    .from('payments')
    .update({ status, updated_at: new Date().toISOString() })
    .eq('reference', reference)
    .in('status', [...OPEN_PAYMENT_STATUSES]);

  if (error) throw error;
}

export interface ClaimSucceededInput {
  readonly reference: string;
  readonly purpose: string;
  readonly providerPaymentId: string | null;
  readonly amount: number;
  readonly currency: string;
}

export async function claimSucceededPayment(input: ClaimSucceededInput): Promise<void> {
  if (input.purpose === 'premium') {
    const { data: row, error: readError } = await dbAdmin
      .from('payments')
      .select('metadata')
      .eq('reference', input.reference)
      .maybeSingle();
    if (readError) throw readError;
    const metadata = (row as { metadata?: Record<string, unknown> | null } | null)?.metadata;

    const { error } = await dbAdmin.rpc('payment_claim_premium', {
      p_reference: input.reference,
      p_provider_payment_id: input.providerPaymentId,
      p_amount: input.amount,
      p_currency: input.currency,
      p_days: premiumDaysFromMetadata(metadata),
    });
    if (error) throw error;
    return;
  }

  if (input.purpose === 'booking') {
    const { error } = await dbAdmin.rpc('payment_claim_booking', {
      p_reference: input.reference,
      p_provider_payment_id: input.providerPaymentId,
      p_amount: input.amount,
      p_currency: input.currency,
    });
    if (error) throw error;
    return;
  }

  if (input.purpose === 'taxi') {
    // Course de taxi : le claim générique clôt le paiement, puis on applique
    // l'effet métier sur la mission (ou un remboursement si elle est morte).
    const { error } = await dbAdmin.rpc('payment_claim_succeeded', {
      p_reference: input.reference,
      p_provider_payment_id: input.providerPaymentId,
      p_amount: input.amount,
      p_currency: input.currency,
    });
    if (error) throw error;

    const { data: payment, error: readError } = await dbAdmin
      .from('payments')
      .select('metadata, mission_id')
      .eq('reference', input.reference)
      .maybeSingle();
    if (readError) throw readError;
    const paymentRow = payment as
      | { metadata?: Record<string, unknown> | null; mission_id?: string | null }
      | null;
    const metadata = paymentRow?.metadata;
    const missionId =
      (typeof paymentRow?.mission_id === 'string' && paymentRow.mission_id) ||
      (typeof metadata?.mission_id === 'string' ? metadata.mission_id : null);
    if (!missionId) return;

    // Rattache le paiement à la mission : nécessaire pour retrouver le
    // paiement lors d'un remboursement tardif (paiements antérieurs à P0.1).
    if (!paymentRow?.mission_id) {
      const { error: linkError } = await dbAdmin
        .from('payments')
        .update({ mission_id: missionId })
        .eq('reference', input.reference);
      if (linkError) throw linkError;
    }

    const { pool } = await import('../../db/pool');

    interface TaxiMissionWebhookRow {
      id: string;
      status: string;
      cancelled_reason?: string | null;
      is_paid: boolean | null;
      price: number | string | null;
      driver_id: string | null;
      client_id: string | null;
      pickup_address: string | null;
      destination_address: string | null;
    }

    const refundLateMissionPayment = async (missionRow: TaxiMissionWebhookRow) => {
      const expired =
        missionRow.status === 'expired' || missionRow.cancelled_reason === 'expired';
      // Paiement tardif sur une mission qui n'aura pas lieu : jamais
      // `is_paid = true`, on rembourse intégralement. Une erreur technique
      // remonte pour que le provider rejoue le webhook.
      try {
        await requestTaxiMissionRefund(missionId, {
          reason: expired ? 'auto_expiry' : 'platform_cancellation',
          reasonDetails: expired
            ? 'Paiement reçu après expiration de la course'
            : 'Paiement reçu après annulation de la course',
          requestedBy: 'system:payment_webhook',
        });
      } catch (refundErr) {
        logger.error('Taxi late payment refund failed', { missionId, error: refundErr });
        throw refundErr;
      }

      if (missionRow.client_id) {
        try {
          const clientRes = await pool.query('SELECT device_token FROM clients WHERE id = $1', [
            missionRow.client_id,
          ]);
          const token = String(clientRes.rows[0]?.device_token || '').trim();
          if (token) {
            await sendNotification(
              token,
              expired ? 'Paiement reçu après expiration' : 'Paiement reçu après annulation',
              'Votre course a été annulée. Le remboursement de votre paiement a été demandé.',
              { type: 'mission_refund', missionId },
            );
          }
        } catch (notifyErr) {
          logger.warn('Notify client taxi late payment failed', { missionId, error: notifyErr });
        }
      }
    };

    const missionResult = await pool.query(
      `SELECT id, status, cancelled_reason, is_paid, price, driver_id, client_id,
              pickup_address, destination_address
         FROM missions
        WHERE id = $1
        LIMIT 1`,
      [missionId],
    );
    const mission = missionResult.rows[0] as TaxiMissionWebhookRow | undefined;
    if (!mission) return;

    if (mission.status === 'cancelled' || mission.status === 'expired') {
      await refundLateMissionPayment(mission);
      return;
    }

    // Transition non payée -> payée uniquement : un webhook rejoué ne
    // redéclenche ni la notification ni l'événement temps réel. On exclut les
    // missions annulées/expirées entre le SELECT et l'UPDATE.
    const paid = await pool.query(
      `UPDATE missions
          SET is_paid = true, payment_reference = COALESCE(payment_reference, $1), updated_at = now()
        WHERE id = $2 AND (is_paid IS NOT TRUE) AND status NOT IN ('cancelled', 'expired')
        RETURNING id, status, driver_id, client_id, price, pickup_address, destination_address`,
      [input.reference, missionId],
    );
    const missionPaid = paid.rows[0] as
      | {
          id: string;
          status?: string;
          driver_id: string | null;
          client_id: string | null;
          price: number | string | null;
          pickup_address: string | null;
          destination_address: string | null;
        }
      | undefined;
    if (!missionPaid) {
      // Course annulée/expirée pendant l'application du webhook : le paiement
      // est réussi mais la course n'aura pas lieu, on rembourse.
      const recheck = await pool.query(
        `SELECT id, status, cancelled_reason, is_paid, price, driver_id, client_id,
                pickup_address, destination_address
           FROM missions
          WHERE id = $1
          LIMIT 1`,
        [missionId],
      );
      const fresh = recheck.rows[0] as TaxiMissionWebhookRow | undefined;
      if (
        fresh &&
        (fresh.status === 'cancelled' || fresh.status === 'expired') &&
        fresh.is_paid !== true
      ) {
        await refundLateMissionPayment(fresh);
      }
      return;
    }

    // Paiement arrivé après complétion : la course a bien eu lieu mais n'était
    // pas réglée à la clôture ; créditer le chauffeur une seule fois (net de
    // la commission plateforme de 15 %).
    let lateEarning: ReturnType<typeof computeTaxiEarning> | null = null;
    if (missionPaid.status === 'completed') {
      const credit = await pool.query(
        `UPDATE missions
            SET driver_credited_at = now(), updated_at = now()
          WHERE id = $1 AND driver_credited_at IS NULL
          RETURNING driver_id, price`,
        [missionId],
      );
      const creditor = credit.rows[0] as
        | { driver_id: string | null; price: number | string | null }
        | undefined;
      if (creditor?.driver_id) {
        lateEarning = computeTaxiEarning(creditor.price ?? missionPaid.price);
        await pool.query(
          `UPDATE drivers
              SET balance = COALESCE(balance, 0) + $1, is_available = true, updated_at = now()
            WHERE id = $2`,
          [lateEarning.driverEarning, String(creditor.driver_id)],
        );
      }
    }

    const driverId = missionPaid.driver_id ? String(missionPaid.driver_id) : null;
    try {
      await pool.query(
        `INSERT INTO mission_dispatch_events (mission_id, driver_id, event_type, reason, meta) VALUES ($1,$2,'paid',NULL,$3::jsonb)`,
        [
          missionId,
          driverId,
          JSON.stringify({
            price: Number(missionPaid.price ?? 0),
            reference: input.reference,
            ...(lateEarning
              ? {
                  commissionPercent: lateEarning.commissionPercent,
                  commission: lateEarning.commission,
                  driverEarning: lateEarning.driverEarning,
                }
              : {}),
          }),
        ],
      );
    } catch (eventErr) {
      logger.warn('Insert mission paid event failed', { missionId, error: eventErr });
    }
    if (driverId) {
      try {
        const driverRes = await pool.query('SELECT device_token FROM drivers WHERE id = $1', [driverId]);
        const token = String(driverRes.rows[0]?.device_token || '').trim();
        if (token) {
          await sendNotification(
            token,
            'Paiement confirmé',
            missionPaid.status === 'completed' && lateEarning
              ? `Le client a réglé la course (${Math.round(Number(missionPaid.price ?? 0))} XOF). Vous avez été crédité de ${lateEarning.driverEarning} XOF (commission plateforme ${lateEarning.commissionPercent} %).`
              : `Le client a réglé la course (${Math.round(Number(missionPaid.price ?? 0))} XOF). Vous pouvez démarrer la course.`,
            { type: 'mission_paid', missionId },
          );
        }
      } catch (notifyErr) {
        logger.warn('Notify driver mission paid failed', { missionId, error: notifyErr });
      }
    }
    try {
      const { getTrackingService } = await import('../../services/locationTracking');
      const tracking = getTrackingService();
      const event = {
        type: 'mission_paid',
        missionId,
        price: Number(missionPaid.price ?? 0),
        timestamp: new Date().toISOString(),
      };
      if (driverId) tracking.broadcastToDriver(driverId, event);
      if (missionPaid.client_id) tracking.broadcastToClient(String(missionPaid.client_id), event);
    } catch {
      // service temps réel non initialisé (tests/scripts) : push déjà envoyé
    }
    return;
  }

  const { error } = await dbAdmin.rpc('payment_claim_succeeded', {
    p_reference: input.reference,
    p_provider_payment_id: input.providerPaymentId,
    p_amount: input.amount,
    p_currency: input.currency,
  });
  if (error) throw error;
}

/**
 * Applique un événement webhook pawaPay.
 *
 * IMPORTANT — gestion d'erreur :
 *   - Les erreurs MÉTIER sont absorbées par `processPawapayWebhook` qui
 *     retourne un résultat.
 *   - Les erreurs TECHNIQUES (DB down, timeout, config absente) remontent.
 *     On les PROPAGE pour que le route handler renvoie 500 et déclenche un
 *     retry côté pawaPay. Sans cela, pawaPay considère le webhook livré et
 *     ne retentera jamais → paiement bloqué en `pending`.
 */
export async function applyPawapayEvent(body: unknown): Promise<ApplyEventResult> {
  try {
    const result = await processPawapayWebhook(body);
    // Le client est informé de la transition réellement appliquée (statut relu
    // en base). Non bloquant et idempotent : les webhooks rejoués sont ignorés.
    if (result.handled) void notifyClientWebhookPayment(body);
    return { handled: result.handled, reason: result.reason };
  } catch (error) {
    logger.error(`Erreur lors du traitement de l'événement pawaPay`, { error });
    // Propager : le route handler DOIT mapper cette exception en 500 pour
    // déclencher un retry pawaPay.
    throw error;
  }
}
