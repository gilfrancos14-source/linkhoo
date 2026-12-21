/**
 * Expiration des checkouts taxi restés ouverts.
 *
 * Même prudence que `expireUnpaidBookings` : si le provider est injoignable,
 * on ne touche à rien ; si le paiement a en réalité réussi, on le réclame
 * (le webhook tardif gère lui-même l'annulation/refund de la mission).
 */

import { dbAdmin } from '../../config/db';
import {
  claimSucceededPayment,
  OPEN_PAYMENT_STATUSES,
} from '../service/applyEvent';
import { lookupProviderPayment } from '../service/providerStatus';
import { sendNotification } from '../../services/notifications';
import { notifyClient } from '../../services/clientNotifications';

export const EXPIRE_TAXI_GRACE_MS = 5 * 60 * 1000;
export const EXPIRE_TAXI_BATCH_SIZE = 50;

interface StaleTaxiPaymentRow {
  id: string;
  reference: string;
  purpose: string;
  amount: number;
  currency: string;
  mission_id: string | null;
  market?: string | null;
}

export interface ExpireUnpaidTaxiResult {
  readonly checked: number;
  readonly expired: number;
  readonly claimed: number;
  readonly notified: number;
  readonly skipped: boolean;
}

const ACTIVE_MISSION_STATUSES = new Set(['pending', 'accepted', 'in_progress']);

async function notifyClientPaymentExpired(payment: StaleTaxiPaymentRow): Promise<boolean> {
  if (!payment.mission_id) return false;

  const { data: missionData, error: missionError } = await dbAdmin
    .from('missions')
    .select('client_id, status, is_paid')
    .eq('id', payment.mission_id)
    .maybeSingle();
  if (missionError) throw missionError;
  const mission = missionData as
    | { client_id: string | null; status: string | null; is_paid: boolean | null }
    | null;
  if (
    !mission?.client_id ||
    mission.is_paid ||
    !ACTIVE_MISSION_STATUSES.has(String(mission.status))
  ) {
    return false;
  }

  const { data: clientData, error: clientError } = await dbAdmin
    .from('clients')
    .select('device_token, email')
    .eq('id', mission.client_id)
    .maybeSingle();
  if (clientError) throw clientError;
  const client = clientData as { device_token?: string | null; email?: string | null } | null;

  const market = String(payment.market ?? 'CI').toLowerCase();
  let notified = false;

  const token = String(client?.device_token || '').trim();
  if (token) {
    await sendNotification(
      token,
      'Lien de paiement expiré',
      'Le lien de paiement de votre course taxi a expiré. Relancez le paiement depuis votre espace client.',
      { type: 'mission_payment_expired', missionId: payment.mission_id },
    );
    notified = true;
  }

  const bell = await notifyClient({
    id: `taxi-payment-expired-${payment.reference}`,
    clientEmail: client?.email,
    type: 'payment_failed',
    message:
      'Le lien de paiement de votre course taxi a expiré. Relancez le paiement depuis votre espace client.',
    actionPath: `/${market}/compte?view=stays`,
    skipEmail: true,
  });
  if (bell) notified = true;

  return notified;
}

export async function expireUnpaidTaxiPayments(
  now: Date = new Date(),
): Promise<ExpireUnpaidTaxiResult> {
  const nowIso = now.toISOString();
  const expiryCutoff = new Date(now.getTime() - EXPIRE_TAXI_GRACE_MS).toISOString();

  const { data, error } = await dbAdmin
    .from('payments')
    .select('id, reference, purpose, amount, currency, mission_id, market')
    .eq('purpose', 'taxi')
    .in('status', [...OPEN_PAYMENT_STATUSES])
    .not('mission_id', 'is', null)
    .lt('expires_at', expiryCutoff)
    .order('expires_at', { ascending: true })
    .limit(EXPIRE_TAXI_BATCH_SIZE);

  if (error) throw error;

  const rows = (data as StaleTaxiPaymentRow[] | null) ?? [];
  let expired = 0;
  let claimed = 0;
  let notified = 0;

  for (const payment of rows) {
    let providerSucceeded = false;
    try {
      const { payment: providerPayment } = await lookupProviderPayment(payment.reference);
      providerSucceeded = providerPayment !== null;

      if (providerPayment) {
        await claimSucceededPayment({
          reference: payment.reference,
          purpose: payment.purpose,
          providerPaymentId: providerPayment.id,
          amount: providerPayment.amount ?? payment.amount,
          currency: providerPayment.currency ?? payment.currency,
        });
        claimed += 1;
      }
    } catch (err) {
      console.error(
        `[payments:expire-taxi] ${payment.reference} :`,
        err instanceof Error ? err.message : err,
      );
      continue;
    }

    if (providerSucceeded) continue;

    const { data: expiredRows, error: updateError } = await dbAdmin
      .from('payments')
      .update({ status: 'expired', updated_at: nowIso })
      .eq('id', payment.id)
      .in('status', [...OPEN_PAYMENT_STATUSES])
      .select('id');
    if (updateError) throw updateError;

    // Aucune ligne mise à jour : un webhook a clos le paiement entre-temps.
    if (!Array.isArray(expiredRows) || expiredRows.length === 0) continue;
    expired += 1;

    try {
      if (await notifyClientPaymentExpired(payment)) notified += 1;
    } catch (notifyErr) {
      console.error(
        `[payments:expire-taxi] notification ${payment.reference} :`,
        notifyErr instanceof Error ? notifyErr.message : notifyErr,
      );
    }
  }

  return { checked: rows.length, expired, claimed, notified, skipped: false };
}
