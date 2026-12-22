import { pool } from '../db/pool';
import {
  findReplacementDriver,
  formatReplacementDriverLabel,
  type ReplacementDriverCandidate,
} from './driverReplacement';
import { sendNotification } from './notifications';
import {
  notifyClientTaxiNoDriver,
  notifyClientTaxiReassigned,
} from './clientNotifications';

export const MAX_TAXI_DISPATCH_ATTEMPTS = 5;

export interface TaxiReassignmentMission {
  id: string;
  client_id: string | null;
  market?: string | null;
  pickup_address?: string | null;
  destination_address?: string | null;
  price?: number | string | null;
  pickup_lat?: unknown;
  pickup_lng?: unknown;
  dispatch_attempts?: number | null;
}

export type TaxiReassignmentVia = 'decline' | 'cancel' | 'redispatch_job';

export interface TaxiReassignmentResult {
  reassigned: boolean;
  driver: ReplacementDriverCandidate | null;
  driverLabel: string | null;
}

interface ClientContact {
  email?: string | null;
  device_token?: string | null;
}

async function loadClientContact(clientId: string | null): Promise<ClientContact | null> {
  if (!clientId) return null;
  const result = await pool.query('SELECT email, device_token FROM clients WHERE id = $1', [
    clientId,
  ]);
  return (result.rows[0] as ClientContact | undefined) ?? null;
}

/**
 * Tente d'assigner un chauffeur de remplacement à une mission sans chauffeur.
 *
 * Effets en cas de succès :
 *  - assignation atomique de la mission (seulement si encore `pending` sans
 *    chauffeur) + `dispatched_at` ;
 *  - événement `reassigned`, notification push au nouveau chauffeur ;
 *  - notification client (push + `client_notifications`) avec le nom et le
 *    véhicule du nouveau chauffeur.
 *
 * En l'absence de remplaçant, la notification « recherche en cours » n'est
 * envoyée que pour un refus / une annulation initiale (pas à chaque passage de
 * la boucle de relance, pour ne pas spammer le client).
 */
export async function attemptTaxiReassignment(params: {
  mission: TaxiReassignmentMission;
  excludeDriverId?: string | null;
  via: TaxiReassignmentVia;
}): Promise<TaxiReassignmentResult> {
  const { mission, via } = params;
  const market = String(mission.market || 'CI').toUpperCase();
  const attempts = Number(mission.dispatch_attempts || 0);
  const cancelled = via === 'cancel';
  const departedText =
    via === 'redispatch_job'
      ? ''
      : cancelled
        ? 'Votre chauffeur a annulé.'
        : 'Votre chauffeur a décliné.';

  let next: ReplacementDriverCandidate | null = null;
  if (attempts < MAX_TAXI_DISPATCH_ATTEMPTS) {
    next = await findReplacementDriver({
      missionId: mission.id,
      excludeDriverId: params.excludeDriverId ?? null,
      market,
      pickupLat: mission.pickup_lat,
      pickupLng: mission.pickup_lng,
    });
  }

  if (next) {
    const assigned = await pool.query(
      `UPDATE missions
          SET driver_id = $2, vehicle_id = $3, status = 'pending',
              dispatched_at = now(), redispatch_attempted_at = now(), updated_at = now()
        WHERE id = $1 AND status = 'pending' AND driver_id IS NULL
          AND EXISTS (
            SELECT 1 FROM drivers d
             WHERE d.id = $2 AND d.status = 'active'
               AND COALESCE(d.is_available, true) = true
          )
          AND NOT EXISTS (
            SELECT 1 FROM missions m
             WHERE m.driver_id = $2 AND m.id <> $1
               AND m.status IN ('pending', 'accepted', 'in_progress')
          )`,
      [mission.id, next.driver_id, next.vehicle_id],
    );
    if ((assigned.rowCount ?? 0) > 0) {
      try {
        await pool.query(
          `INSERT INTO mission_dispatch_events (mission_id, driver_id, event_type, reason, meta) VALUES ($1,$2,'reassigned',NULL,$3::jsonb)`,
          [
            mission.id,
            next.driver_id,
            JSON.stringify({ fromDriverId: params.excludeDriverId ?? null, via }),
          ],
        );
      } catch (eventErr) {
        console.warn('[taxi] reassigned event insert failed:', eventErr);
      }

      const driverLabel = formatReplacementDriverLabel(next);
      if (next.device_token) {
        await sendNotification(
          String(next.device_token),
          'Nouvelle demande de course',
          `Course de ${mission.pickup_address} à ${mission.destination_address}. Prix indicatif : ${Number(mission.price ?? 0)} XOF. Ouvrez l'application pour accepter.`,
          { type: 'mission_request', missionId: mission.id },
        );
      }

      try {
        const client = await loadClientContact(mission.client_id);
        const clientMessage =
          via === 'redispatch_job'
            ? `Un nouveau chauffeur a été assigné à votre course : ${driverLabel}.`
            : `${departedText} Nouveau chauffeur : ${driverLabel}.`;
        if (client?.device_token) {
          await sendNotification(
            String(client.device_token),
            'Nouveau chauffeur assigné',
            clientMessage,
            { type: 'mission_reassigning', missionId: mission.id },
          );
        }
        void notifyClientTaxiReassigned({
          missionId: mission.id,
          driverId: next.driver_id,
          clientEmail: client?.email,
          driverLabel,
          cancelled,
          redispatch: via === 'redispatch_job',
          market,
        });
      } catch (notifyErr) {
        console.warn('[taxi] reassigned client notify error:', notifyErr);
      }

      return { reassigned: true, driver: next, driverLabel };
    }
  }

  if (via !== 'redispatch_job') {
    try {
      const client = await loadClientContact(mission.client_id);
      if (client?.device_token) {
        await sendNotification(
          String(client.device_token),
          'Recherche de chauffeur en cours',
          `${departedText} Nous recherchons un autre chauffeur disponible.`,
          { type: 'mission_declined_pending', missionId: mission.id },
        );
      }
      void notifyClientTaxiNoDriver({
        missionId: mission.id,
        fromDriverId: params.excludeDriverId ?? null,
        clientEmail: client?.email,
        cancelled,
        market,
      });
    } catch (notifyErr) {
      console.warn('[taxi] no replacement client notify error:', notifyErr);
    }
  }

  return { reassigned: false, driver: null, driverLabel: null };
}
