import { pool } from '../db/pool';
import {
  attemptTaxiReassignment,
  MAX_TAXI_DISPATCH_ATTEMPTS,
  type TaxiReassignmentMission,
} from './taxiReassignment';

export const TAXI_REDISPATCH_INTERVAL_MS = 60_000;
export const TAXI_REDISPATCH_COOLDOWN_SECONDS = 45;
export const TAXI_REDISPATCH_BATCH_SIZE = 20;

export interface RedispatchTaxiMissionsResult {
  scanned: number;
  reassigned: number;
  missionIds: string[];
}

interface ClaimedMissionRow extends TaxiReassignmentMission {
  id: string;
  client_id: string | null;
}

/**
 * Boucle de relance des missions taxi `pending` sans chauffeur.
 *
 * Après un refus / une annulation où aucun remplaçant n'était disponible
 * immédiatement, la mission reste `pending` avec `driver_id = NULL`. Cette
 * tâche retente périodiquement la recherche (tri ETA Matrix) tant que :
 *  - la mission n'a pas expiré (même fenêtre que `expireStalePendingMissions`) ;
 *  - `dispatch_attempts` reste sous le plafond ;
 *  - le cooldown depuis la dernière tentative (`redispatch_attempted_at`) est
 *    écoulé.
 *
 * Concurrence : la sélection + claim (`redispatch_attempted_at = now()`) se
 * font dans un seul `UPDATE ... FOR UPDATE SKIP LOCKED`, donc deux instances
 * API ne traitent jamais la même mission au même moment.
 */
export async function redispatchUnassignedTaxiMissions(): Promise<RedispatchTaxiMissionsResult> {
  const claimed = await pool.query(
    `WITH claimed AS (
       SELECT m.id
         FROM missions m
        WHERE m.status = 'pending'
          AND m.driver_id IS NULL
          AND COALESCE(m.dispatch_attempts, 0) < $1
          AND (
            m.redispatch_attempted_at IS NULL
            OR m.redispatch_attempted_at <= now() - make_interval(secs => $2::int)
          )
          AND COALESCE(m.dispatched_at, m.created_at) > now() - make_interval(
            mins => COALESCE(
              (SELECT t.dispatch_timeout_minutes FROM taxi_market_settings t WHERE t.market = m.market),
              30
            )
          )
        ORDER BY m.created_at ASC
        LIMIT $3
        FOR UPDATE SKIP LOCKED
     )
     UPDATE missions m
        SET redispatch_attempted_at = now()
       FROM claimed
      WHERE m.id = claimed.id
     RETURNING m.id, m.client_id, m.market, m.pickup_address, m.destination_address,
               m.price, m.pickup_lat, m.pickup_lng, m.dispatch_attempts`,
    [MAX_TAXI_DISPATCH_ATTEMPTS, TAXI_REDISPATCH_COOLDOWN_SECONDS, TAXI_REDISPATCH_BATCH_SIZE],
  );

  const missions = (claimed.rows ?? []) as ClaimedMissionRow[];
  if (missions.length === 0) {
    return { scanned: 0, reassigned: 0, missionIds: [] };
  }

  let reassigned = 0;
  const missionIds: string[] = [];
  for (const mission of missions) {
    let failed = false;
    try {
      const outcome = await attemptTaxiReassignment({
        mission,
        excludeDriverId: null,
        via: 'redispatch_job',
      });
      if (outcome.reassigned) {
        reassigned += 1;
        missionIds.push(String(mission.id));
      } else {
        failed = true;
      }
    } catch (error) {
      failed = true;
      console.warn('[taxi] redispatch mission failed:', { missionId: mission.id, error });
    }
    if (failed) {
      // Chaque passage de la boucle consomme une tentative, même en échec
      // (Matrix indisponible, aucun candidat) pour respecter le plafond.
      try {
        await pool.query(
          `UPDATE missions
              SET dispatch_attempts = COALESCE(dispatch_attempts, 0) + 1,
                  updated_at = now()
            WHERE id = $1 AND status = 'pending' AND driver_id IS NULL`,
          [mission.id],
        );
      } catch (attemptErr) {
        console.warn('[taxi] redispatch attempt increment failed:', {
          missionId: mission.id,
          error: attemptErr,
        });
      }
    }
  }

  console.info('[taxi] redispatch unassigned missions', {
    scanned: missions.length,
    reassigned,
    missionIds,
  });
  return { scanned: missions.length, reassigned, missionIds };
}
