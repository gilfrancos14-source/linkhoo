import { pool } from '../db/pool';
import { sendNotification } from './notifications';

type ExpiredMissionRow = {
  id: string;
  driver_id: string | null;
  client_id: string | null;
  pickup_address: string | null;
  destination_address: string | null;
  market: string | null;
};

export interface ExpireStalePendingMissionsResult {
  expired: number;
  missionIds: string[];
}

/**
 * Expire les missions taxi "pending" dont le délai de dispatch est dépassé.
 *
 * Le délai est lu par marché (`taxi_market_settings.dispatch_timeout_minutes`,
 * défaut 30 min) et calculé depuis `dispatched_at` (dernier envoi/réassignation)
 * avec fallback sur `created_at`.
 *
 * Effets : mission annulée (reason=expired), chauffeur libéré s'il n'a pas
 * d'autre mission active, événement `expired`, notification push client/chauffeur,
 * broadcast WS best-effort.
 */
export async function expireStalePendingMissions(): Promise<ExpireStalePendingMissionsResult> {
  const expiredRes = await pool.query(
    `WITH expired AS (
       UPDATE missions m
          SET status = 'cancelled',
              cancelled_reason = 'expired',
              expired_at = now(),
              updated_at = now()
        WHERE m.status = 'pending'
          AND COALESCE(m.dispatched_at, m.created_at) < now() - make_interval(
            mins => COALESCE(
              (SELECT t.dispatch_timeout_minutes FROM taxi_market_settings t WHERE t.market = m.market),
              30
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

  const rows = (expiredRes.rows ?? []) as ExpiredMissionRow[];
  if (rows.length === 0) return { expired: 0, missionIds: [] };

  for (const row of rows) {
    const missionId = String(row.id);
    const pickup = row.pickup_address ?? 'point de départ';
    const destination = row.destination_address ?? 'destination';

    try {
      await pool.query(
        `INSERT INTO mission_dispatch_events (mission_id, driver_id, event_type, reason, meta)
         VALUES ($1, $2, 'expired', 'dispatch_timeout', $3::jsonb)`,
        [missionId, row.driver_id ?? null, JSON.stringify({ market: row.market ?? null })],
      );
    } catch (e) {
      console.warn('[taxi] expire mission event insert failed:', { missionId, error: e });
    }

    // Notifications push best-effort (ne pas bloquer le job).
    try {
      if (row.client_id) {
        const clientRes = await pool.query('SELECT device_token FROM clients WHERE id = $1', [
          row.client_id,
        ]);
        const token = String(clientRes.rows[0]?.device_token || '').trim();
        if (token) {
          await sendNotification(
            token,
            'Course expirée',
            `Aucun chauffeur n'a accepté la course ${pickup} → ${destination} à temps. Vous pouvez relancer une demande.`,
            { type: 'mission_expired', missionId },
          );
        }
      }
    } catch (e) {
      console.warn('[taxi] expire mission client notify failed:', { missionId, error: e });
    }

    try {
      if (row.driver_id) {
        const driverRes = await pool.query('SELECT device_token FROM drivers WHERE id = $1', [
          row.driver_id,
        ]);
        const token = String(driverRes.rows[0]?.device_token || '').trim();
        if (token) {
          await sendNotification(
            token,
            'Demande de course expirée',
            `La demande ${pickup} → ${destination} a expiré faute d'acceptation.`,
            { type: 'mission_expired', missionId },
          );
        }
      }
    } catch (e) {
      console.warn('[taxi] expire mission driver notify failed:', { missionId, error: e });
    }

    try {
      const { getTrackingService } = await import('./locationTracking');
      const tracking = getTrackingService();
      const event = { type: 'mission_expired', missionId, timestamp: new Date().toISOString() };
      if (row.client_id) {
        tracking.broadcastToClient(String(row.client_id), event);
        tracking.removeSubscriptionForMission(String(row.client_id), missionId);
      }
      if (row.driver_id) tracking.broadcastToDriver(String(row.driver_id), event);
    } catch {
      // service temps réel non initialisé
    }
  }

  console.info('[taxi] expired stale pending missions', { count: rows.length, ids: rows.map((r) => r.id) });
  return { expired: rows.length, missionIds: rows.map((r) => String(r.id)) };
}
