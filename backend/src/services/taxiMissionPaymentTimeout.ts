import { pool } from '../db/pool';
import { sendNotification } from './notifications';

type ExpiredAcceptedRow = {
  id: string;
  driver_id: string | null;
  client_id: string | null;
  pickup_address: string | null;
  destination_address: string | null;
  market: string | null;
};

export interface ExpireUnpaidAcceptedMissionsResult {
  expired: number;
  missionIds: string[];
}

function isEnabled(): boolean {
  const raw = process.env.TAXI_PAYMENT_TIMEOUT_ENABLED;
  if (raw == null || raw === '') return true; // activé par défaut
  const v = raw.trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes' || v === 'on';
}

/**
 * P1.3 : annule les missions acceptées mais non payées après le délai configuré.
 *
 * Délai : `taxi_market_settings.payment_timeout_minutes` (défaut 15 min), calculé
 * depuis `price_finalized_at` (moment de l'acceptation) avec fallback `updated_at`.
 *
 * Effets : mission annulée (`payment_timeout`), chauffeur libéré s'il n'a pas
 * d'autre mission active, événement, push client+chauffeur, WS best-effort.
 */
export async function expireUnpaidAcceptedMissions(): Promise<ExpireUnpaidAcceptedMissionsResult> {
  if (!isEnabled()) {
    return { expired: 0, missionIds: [] };
  }

  const expiredRes = await pool.query(
    `WITH expired AS (
       UPDATE missions m
          SET status = 'cancelled',
              cancelled_reason = 'payment_timeout',
              cancelled_at = now(),
              updated_at = now()
        WHERE m.status = 'accepted'
          AND m.is_paid IS NOT TRUE
          AND COALESCE(m.price_finalized_at, m.updated_at, m.created_at) < now() - make_interval(
            mins => GREATEST(
              1,
              COALESCE(
                (SELECT t.payment_timeout_minutes FROM taxi_market_settings t WHERE t.market = m.market),
                15
              )
            )
          )
        RETURNING m.id, m.driver_id, m.client_id, m.pickup_address, m.destination_address, m.market
     ), freed_drivers AS (
       UPDATE drivers d
          SET is_available = true, updated_at = now()
        WHERE d.id IN (SELECT driver_id FROM expired WHERE driver_id IS NOT NULL)
          AND NOT EXISTS (
            SELECT 1 FROM missions m
             WHERE m.driver_id = d.id
               AND m.status IN ('accepted', 'in_progress')
          )
        RETURNING d.id
     )
     SELECT * FROM expired`,
  );

  const rows = (expiredRes.rows ?? []) as ExpiredAcceptedRow[];
  if (rows.length === 0) return { expired: 0, missionIds: [] };

  for (const row of rows) {
    const missionId = String(row.id);
    const pickup = row.pickup_address ?? 'point de départ';
    const destination = row.destination_address ?? 'destination';

    try {
      await pool.query(
        `INSERT INTO mission_dispatch_events (mission_id, driver_id, event_type, reason, meta)
         VALUES ($1, $2, 'cancelled', 'payment_timeout', $3::jsonb)`,
        [missionId, row.driver_id ?? null, JSON.stringify({ market: row.market ?? null, by: 'system' })],
      );
    } catch (e) {
      console.warn('[taxi] payment timeout event insert failed:', { missionId, error: e });
    }

    try {
      if (row.client_id) {
        const clientRes = await pool.query('SELECT device_token FROM clients WHERE id = $1', [row.client_id]);
        const token = String(clientRes.rows[0]?.device_token || '').trim();
        if (token) {
          await sendNotification(
            token,
            'Course annulée (paiement expiré)',
            `La course ${pickup} → ${destination} a été annulée car le paiement n'a pas été effectué à temps. Vous pouvez relancer une demande.`,
            { type: 'mission_payment_timeout', missionId },
          );
        }
      }
    } catch (e) {
      console.warn('[taxi] payment timeout client notify failed:', { missionId, error: e });
    }

    try {
      if (row.driver_id) {
        const driverRes = await pool.query('SELECT device_token FROM drivers WHERE id = $1', [row.driver_id]);
        const token = String(driverRes.rows[0]?.device_token || '').trim();
        if (token) {
          await sendNotification(
            token,
            'Course annulée (paiement client expiré)',
            `La course ${pickup} → ${destination} a été annulée car le client n'a pas payé à temps. Vous êtes de nouveau disponible.`,
            { type: 'mission_payment_timeout', missionId },
          );
        }
      }
    } catch (e) {
      console.warn('[taxi] payment timeout driver notify failed:', { missionId, error: e });
    }

    try {
      const { getTrackingService } = await import('./locationTracking');
      const tracking = getTrackingService();
      const event = { type: 'mission_payment_timeout', missionId, timestamp: new Date().toISOString() };
      if (row.client_id) {
        tracking.broadcastToClient(String(row.client_id), event);
        tracking.removeSubscriptionForMission(String(row.client_id), missionId);
      }
      if (row.driver_id) tracking.broadcastToDriver(String(row.driver_id), event);
    } catch {
      // service temps réel non initialisé
    }
  }

  console.info('[taxi] expired unpaid accepted missions', { count: rows.length, ids: rows.map((r) => r.id) });
  return { expired: rows.length, missionIds: rows.map((r) => String(r.id)) };
}
