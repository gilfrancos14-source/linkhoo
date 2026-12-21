/**
 * Rappels avant expiration des réservations (P1.8).
 *
 * - pending : rappel gérant à H+12, rappel client à H+20 (TTL 24 h).
 * - confirmée non payée : rappel client à H+6 et H+18 (TTL 24 h).
 *
 * Idempotent via IDs de notifications déterministes.
 */

import { dbAdmin } from '../config/db';
import { logger } from '../lib/logger';
import { notifyClient } from '../services/clientNotifications';
import { sendNotification } from '../services/notifications';
import { publishNotificationChanged } from '../utils/realtime';

const PENDING_TTL_HOURS = 24;
const UNPAID_CONFIRMED_TTL_HOURS = 24;

type PendingRow = {
  id: string;
  client_email: string | null;
  room_id: string | null;
  room_title: string | null;
  created_at: string;
};

type ConfirmedRow = {
  id: string;
  client_email: string | null;
  room_id: string | null;
  room_title: string | null;
  responded_at: string | null;
};

function hoursSince(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms)) return null;
  return ms / (60 * 60 * 1000);
}

async function pushToClientByEmail(email: string | null | undefined, title: string, body: string, data: Record<string, string>) {
  const normalized = String(email ?? '').trim().toLowerCase();
  if (!normalized) return;
  try {
    const { data: client } = await dbAdmin
      .from('clients')
      .select('device_token')
      .ilike('email', normalized)
      .maybeSingle();
    const token = String((client as { device_token?: string | null } | null)?.device_token || '').trim();
    if (token) await sendNotification(token, title, body, data);
  } catch (err) {
    logger.warn('[reservationReminders] push client échec', { email: normalized, error: err });
  }
}

async function notifyGerantReminder(input: {
  reservationId: string;
  roomId: string | null;
  roomTitle: string | null;
  clientEmail: string | null;
  message: string;
  dedupeId: string;
}) {
  try {
    if (!input.roomId) return;
    const { data: room } = await dbAdmin.from('rooms').select('gerant_id').eq('id', input.roomId).maybeSingle();
    const gerantId = (room as { gerant_id?: string | null } | null)?.gerant_id ?? null;
    if (!gerantId) return;

    const { data, error } = await dbAdmin
      .from('notifications')
      .upsert(
        {
          id: input.dedupeId,
          type: 'reservation',
          room_title: input.roomTitle,
          room_id: input.roomId,
          client_name: null,
          client_email: input.clientEmail,
          client_phone: null,
          message: input.message,
          reservation_id: input.reservationId,
          gerant_id: gerantId,
        },
        { onConflict: 'id', ignoreDuplicates: true },
      )
      .select('id')
      .maybeSingle();
    if (error) {
      logger.warn('[reservationReminders] notification gérant échec', { error, reservationId: input.reservationId });
      return;
    }
    if (data) publishNotificationChanged('gerant');
  } catch (err) {
    logger.warn('[reservationReminders] notification gérant exception', { error: err });
  }
}

export async function sendReservationReminders(): Promise<void> {
  try {
    // Pending reminders (créées il y a < 24h, pas encore traitées)
    const { data: pending } = await dbAdmin
      .from('reservations')
      .select('id, client_email, room_id, room_title, created_at')
      .eq('statut', 'en_attente')
      .in('payment_status', ['unpaid', 'failed'])
      .gte('created_at', new Date(Date.now() - PENDING_TTL_HOURS * 60 * 60 * 1000).toISOString())
      .order('created_at', { ascending: false })
      .limit(200);

    for (const r of (pending ?? []) as PendingRow[]) {
      const ageH = hoursSince(r.created_at);
      if (ageH == null) continue;
      const room = r.room_title ?? 'votre logement';
      const remaining = Math.max(0, Math.ceil(PENDING_TTL_HOURS - ageH));

      if (ageH >= 12 && ageH < 20) {
        await notifyGerantReminder({
          reservationId: r.id,
          roomId: r.room_id,
          roomTitle: r.room_title,
          clientEmail: r.client_email,
          dedupeId: `reservation-reminder-pending-gerant-h12-${r.id}`,
          message: `Rappel : demande en attente pour "${room}" (expire dans ~${remaining} h si non traitée).`,
        });
      }
      if (ageH >= 20) {
        const msg = `Rappel : votre demande pour "${room}" expire bientôt (environ ${remaining} h) si l'hôte ne répond pas.`;
        await notifyClient({
          id: `reservation-reminder-pending-client-h20-${r.id}`,
          clientEmail: r.client_email,
          type: 'reservation_cancelled', // template email existant ; message explicite
          roomId: r.room_id,
          roomTitle: r.room_title,
          message: msg,
          actionPath: '/ci/suivi-reservation',
        });
        await pushToClientByEmail(r.client_email, 'Demande de réservation bientôt expirée', msg, {
          type: 'reservation_pending_reminder',
          reservationId: r.id,
        });
      }
    }

    // Confirmed but unpaid reminders
    const { data: confirmed } = await dbAdmin
      .from('reservations')
      .select('id, client_email, room_id, room_title, responded_at')
      .eq('statut', 'confirmee')
      .in('payment_status', ['unpaid', 'failed'])
      .not('responded_at', 'is', null)
      .gte('responded_at', new Date(Date.now() - UNPAID_CONFIRMED_TTL_HOURS * 60 * 60 * 1000).toISOString())
      .order('responded_at', { ascending: false })
      .limit(200);

    for (const r of (confirmed ?? []) as ConfirmedRow[]) {
      const ageH = hoursSince(r.responded_at);
      if (ageH == null) continue;
      const room = r.room_title ?? 'votre logement';
      const remaining = Math.max(0, Math.ceil(UNPAID_CONFIRMED_TTL_HOURS - ageH));
      const msg = `Rappel : votre réservation pour "${room}" est confirmée mais non payée. Payez sous ~${remaining} h pour éviter l'annulation.`;
      const bucket = ageH >= 18 ? 'h18' : ageH >= 6 ? 'h6' : null;
      if (!bucket) continue;
      await notifyClient({
        id: `reservation-reminder-unpaid-client-${bucket}-${r.id}`,
        clientEmail: r.client_email,
        type: 'payment_failed', // canal email/push paiement approprié
        roomId: r.room_id,
        roomTitle: r.room_title,
        message: msg,
        actionPath: '/ci/suivi-reservation',
      });
      await pushToClientByEmail(r.client_email, 'Paiement de réservation en attente', msg, {
        type: 'reservation_payment_reminder',
        reservationId: r.id,
      });
    }
  } catch (error) {
    logger.warn('[reservationReminders] échec job (non bloquant)', { error });
  }
}
