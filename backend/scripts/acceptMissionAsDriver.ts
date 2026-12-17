import 'dotenv/config';
import jwt from 'jsonwebtoken';
import { pool } from '../src/db/pool';

/**
 * Accepte une mission taxi en attente au nom d'un chauffeur, exactement comme
 * le ferait l'app chauffeur (JWT driver + position GPS fournie à l'acceptation).
 *
 * Usage :
 *   npx tsx scripts/acceptMissionAsDriver.ts                     # prochaine mission en attente de Koffi Mensah
 *   npx tsx scripts/acceptMissionAsDriver.ts <missionId>         # mission précise
 *   npx tsx scripts/acceptMissionAsDriver.ts <missionId> <lat> <lng>
 */
async function main() {
  const [missionArg, latArg, lngArg] = process.argv.slice(2);

  const driverRes = await pool.query(
    `SELECT id, first_name, last_name FROM drivers WHERE first_name = 'Koffi' AND last_name = 'Mensah' LIMIT 1`,
  );
  const driver = driverRes.rows[0];
  if (!driver) throw new Error('Chauffeur Koffi Mensah introuvable');

  const missionId = missionArg
    || (await pool.query(
      `SELECT id FROM missions WHERE driver_id = $1 AND status = 'pending' ORDER BY created_at DESC LIMIT 1`,
      [driver.id],
    )).rows[0]?.id;
  if (!missionId) throw new Error('Aucune mission en attente pour Koffi Mensah');

  const missionRes = await pool.query(
    `SELECT id, status, pickup_address, destination_address FROM missions WHERE id = $1`,
    [missionId],
  );
  if (missionRes.rows.length === 0) throw new Error(`Mission ${missionId} introuvable`);
  const mission = missionRes.rows[0];
  console.log(`Mission ${mission.id} (${mission.status}) : ${mission.pickup_address} -> ${mission.destination_address}`);

  const token = jwt.sign(
    { role: 'driver', id: driver.id },
    process.env.DRIVER_JWT_SECRET!,
    { expiresIn: '1h' },
  );

  // Position GPS supposée du chauffeur au moment de l'acceptation (Cotonou par défaut).
  const lat = Number(latArg ?? 6.3703);
  const lng = Number(lngArg ?? 2.3912);

  const res = await fetch(`http://127.0.0.1:${process.env.PORT || 3001}/api/drivers/missions/${mission.id}/accept`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ lat, lng }),
  });
  console.log(`HTTP ${res.status} : ${await res.text()}`);

  const after = await pool.query(
    `SELECT status, price, price_finalized_at, is_paid FROM missions WHERE id = $1`,
    [mission.id],
  );
  console.log('État final :', JSON.stringify(after.rows[0]));

  await pool.end();
}

void main().catch((e) => { console.error(e); process.exit(1); });
