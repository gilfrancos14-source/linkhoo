/**
 * Test de bout en bout d'un retrait chauffeur en SANDBOX uniquement.
 * Usage: npm run pawapay:payout:smoke -- --phone=+2250700000000 --amount=5000 --yes
 * Aucun appel en live : le script refuse PAWAPAY_ENV != sandbox.
 */
import 'dotenv/config';
import { getPawapayConfig } from '../src/payments/pawapay/config';
import { pool } from '../src/db/pool';
import { createToken } from '../src/utils/jwt';
import {
  saveDriverPayoutSettings,
  setDriverPayoutVerification,
  requestDriverWithdrawal,
  listDriverPayouts,
} from '../src/services/driverPayouts';

function arg(name: string): string | undefined {
  const flag = process.argv.find((a) => a.startsWith(`--${name}=`));
  return flag?.slice(name.length + 3);
}

async function main() {
  const cfg = getPawapayConfig();
  if (cfg.environment !== 'sandbox') {
    throw new Error('REFUSÉ: ce script ne s exécute qu en sandbox (PAWAPAY_ENV=sandbox).');
  }
  const phone = arg('phone');
  const amount = Number(arg('amount') ?? '5000');
  const provider = arg('provider') ?? 'ORANGE_CIV';
  if (!phone || !process.argv.includes('--yes')) {
    console.log('Usage: npm run pawapay:payout:smoke -- --phone=+2250700000000 [--amount=5000] [--provider=ORANGE_CIV] --yes');
    process.exitCode = 1;
    return;
  }
  if (!Number.isInteger(amount) || amount < 500) throw new Error('amount doit être un entier >= 500 XOF');

  process.env.ADMIN_JWT_SECRET ??= 'pawapay-smoke-secret';
  const email = `payout-smoke-${Date.now()}@example.test`;
  const inserted = await pool.query(
    `INSERT INTO drivers (first_name, last_name, email, phone_number, password, address, status, current_step, balance, market)
     VALUES ('Payout', 'Smoke', $1, $2, 'x', 'Test', 'active', 'completed', $3, 'CI')
     RETURNING id`,
    [email, phone, amount + 1000]
  );
  const driverId = String(inserted.rows[0].id);
  console.log('driver test:', driverId);

  const settings = await saveDriverPayoutSettings(driverId, {
    method: 'mobile_money', phone, provider, holder_name: 'Payout Smoke', market: 'CI',
  });
  await setDriverPayoutVerification(driverId, true);
  console.log('destination vérifiée:', settings.payout_phone, settings.payout_provider);

  const result = await requestDriverWithdrawal(driverId, amount);
  console.log('retrait créé:', {
    reference: result.payout.reference,
    status: result.payout.status,
    failure_code: result.payout.failure_code,
    failure_message: result.payout.failure_message,
    net_amount: Number(result.payout.net_amount),
    currency: result.payout.currency,
  });

  const fresh = await pool.query('SELECT status, provider_transfer_id FROM driver_payouts WHERE id = $1', [result.payout.id]);
  console.log('statut final:', fresh.rows[0]);
  console.log('token driver (pour appels API):', createToken({ id: driverId, role: 'driver' }).slice(0, 40) + '...');

  const history = await listDriverPayouts(driverId);
  console.log('historique payouts:', history.length);
}
main().catch((error) => { console.error('SMOKE FAILED:', (error as Error).message); process.exitCode = 1; });
