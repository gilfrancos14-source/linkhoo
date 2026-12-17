import 'dotenv/config';
import { pool } from '../src/db/pool';
import { notifyClientTaxiAccepted } from '../src/services/clientNotifications';

/**
 * Recrée (une seule fois, idempotent) la notification « course acceptée »
 * pour une mission déjà acceptée — utile pour vérifier la cloche/toast côté
 * client sans rejouer toute la réservation.
 *
 * Usage : npx tsx scripts/notifyTaxiAccepted.ts [missionId]
 */
async function main() {
  const missionArg = process.argv[2];
  const missionRes = missionArg
    ? await pool.query(`SELECT id, client_id, price, market, reservation_id FROM missions WHERE id = $1`, [missionArg])
    : await pool.query(
      `SELECT id, client_id, price, market, reservation_id FROM missions
       WHERE status = 'accepted' ORDER BY price_finalized_at DESC NULLS LAST LIMIT 1`,
    );
  const mission = missionRes.rows[0];
  if (!mission) throw new Error('Mission acceptée introuvable');

  const client = (await pool.query(`SELECT email FROM clients WHERE id = $1`, [mission.client_id])).rows[0];
  if (!client?.email) throw new Error('E-mail du client introuvable');

  let roomId: string | null = null;
  let roomTitle: string | null = null;
  if (mission.reservation_id) {
    const resa = (await pool.query(`SELECT room_id, room_title FROM reservations WHERE id = $1`, [mission.reservation_id])).rows[0];
    roomId = resa?.room_id ?? null;
    roomTitle = resa?.room_title ?? null;
  }

  const created = await notifyClientTaxiAccepted({
    missionId: mission.id,
    clientEmail: client.email,
    price: mission.price,
    market: mission.market,
    roomId,
    roomTitle,
  });
  console.log(`Mission ${mission.id} → notification créée : ${created ? 'oui' : 'non (doublon/erreur)'}`);

  await pool.end();
}

void main().catch((e) => { console.error(e); process.exit(1); });
