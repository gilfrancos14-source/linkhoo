/**
 * Expire automatiquement les réservations en attente qui dépassent 24h.
 *
 * Le job SQL marque les lignes (`stale_pending`) puis ce job envoie les
 * notifications (cloche + email) de façon idempotente.
 */

import { dbAdmin } from '../config/db';
import { logger } from '../lib/logger';
import { notifyClient } from '../services/clientNotifications';
import { sendNotification } from '../services/notifications';

export async function expireStalePending(): Promise<void> {
  try {
    logger.info("[expireStalePending] Début du job d'expiration des réservations en attente");

    const { data: count, error } = await dbAdmin.rpc('expire_stale_pending_reservations', {
      p_ttl_hours: 24,
    });

    if (error) {
      logger.error("[expireStalePending] Erreur lors de l'exécution:", error.message);
      throw error;
    }

    const expiredCount = Number(count ?? 0);
    if (expiredCount <= 0) {
      logger.info('[expireStalePending] Aucune réservation en attente à expirer');
      return;
    }

    logger.info(`[expireStalePending] ${expiredCount} réservation(s) en attente expirée(s)`);

    const { data: reservations, error: fetchError } = await dbAdmin
      .from('reservations')
      .select('id, client_email, room_id, room_title, date_debut, date_fin')
      .eq('statut', 'annulee')
      .eq('annulee_reason', 'stale_pending')
      .order('responded_at', { ascending: false })
      .limit(Math.max(expiredCount, 50));

    if (fetchError) {
      logger.error('[expireStalePending] Erreur récupération réservations expirées:', fetchError.message);
      return;
    }

    for (const r of reservations ?? []) {
      const room = (r.room_title as string | null) ?? 'votre logement';
      const message = `Votre demande de réservation pour "${room}" a expiré (pas de réponse de l'hôte sous 24 h). Vous pouvez refaire une demande.`;
      await notifyClient({
        id: `reservation-expired-pending-${r.id}`,
        clientEmail: r.client_email as string | null,
        type: 'reservation_cancelled',
        roomId: r.room_id as string | null,
        roomTitle: r.room_title as string | null,
        message,
        actionPath: '/ci/suivi-reservation',
      });

      // Push best-effort (si le client a un device token).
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
            await sendNotification(token, 'Demande de réservation expirée', message, {
              type: 'reservation_expired',
              reservationId: String(r.id),
            });
          }
        }
      } catch (pushErr) {
        logger.warn('[expireStalePending] push échec (non bloquant)', { id: r.id, error: pushErr });
      }
    }
  } catch (error) {
    logger.error('[expireStalePending] Échec du job:', error instanceof Error ? error.message : error);
    throw error;
  }
}
