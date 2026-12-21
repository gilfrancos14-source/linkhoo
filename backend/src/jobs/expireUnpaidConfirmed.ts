/**
 * Annule automatiquement les réservations confirmées non payées après 24h.
 *
 * Le job SQL marque les lignes (`payment_timeout`) puis ce job envoie les
 * notifications (cloche + email) de façon idempotente.
 */

import { dbAdmin } from '../config/db';
import { logger } from '../lib/logger';
import { notifyClient } from '../services/clientNotifications';
import { sendNotification } from '../services/notifications';

export async function expireUnpaidConfirmed(): Promise<void> {
  try {
    logger.info("[expireUnpaidConfirmed] Début du job d'annulation des réservations confirmées non payées");

    const { data: count, error } = await dbAdmin.rpc('expire_unpaid_confirmed_reservations', {
      p_payment_timeout_hours: 24,
    });

    if (error) {
      logger.error("[expireUnpaidConfirmed] Erreur lors de l'exécution:", error.message);
      throw error;
    }

    const expiredCount = Number(count ?? 0);
    if (expiredCount <= 0) {
      logger.info('[expireUnpaidConfirmed] Aucune réservation confirmée non payée à annuler');
      return;
    }

    logger.info(`[expireUnpaidConfirmed] ${expiredCount} réservation(s) confirmée(s) non payée(s) annulée(s)`);

    const { data: reservations, error: fetchError } = await dbAdmin
      .from('reservations')
      .select('id, client_email, room_id, room_title, date_debut, date_fin')
      .eq('statut', 'annulee')
      .eq('annulee_reason', 'payment_timeout')
      .order('responded_at', { ascending: false })
      .limit(Math.max(expiredCount, 50));

    if (fetchError) {
      logger.error('[expireUnpaidConfirmed] Erreur récupération réservations annulées:', fetchError.message);
      return;
    }

    for (const r of reservations ?? []) {
      const room = (r.room_title as string | null) ?? 'votre logement';
      const message = `Votre réservation confirmée pour "${room}" a été annulée car le paiement n'a pas été reçu à temps. Vous pouvez refaire une demande.`;
      await notifyClient({
        id: `reservation-expired-unpaid-${r.id}`,
        clientEmail: r.client_email as string | null,
        type: 'reservation_cancelled',
        roomId: r.room_id as string | null,
        roomTitle: r.room_title as string | null,
        message,
        actionPath: '/ci/suivi-reservation',
      });

      try {
        const email = String(r.client_email ?? '').trim().toLowerCase();
        if (email) {
          const { data: client } = await dbAdmin
            .from('clients')
            .select('device_token')
            .ilike('email', email)
            .maybeSingle();
          const token = String((client as { device_token?: string | null } | null)?.device_token || '').trim();
          if (token) {
            await sendNotification(token, 'Réservation annulée (paiement expiré)', message, {
              type: 'reservation_payment_timeout',
              reservationId: String(r.id),
            });
          }
        }
      } catch (pushErr) {
        logger.warn('[expireUnpaidConfirmed] push échec (non bloquant)', { id: r.id, error: pushErr });
      }
    }
  } catch (error) {
    logger.error('[expireUnpaidConfirmed] Échec du job:', error instanceof Error ? error.message : error);
    throw error;
  }
}
