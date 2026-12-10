/**
 * Diagnostic PawaPay (aucun secret affiché, aucun appel modifiant l'état).
 * Usage: npm run pawapay:check
 */
import 'dotenv/config';
import { getPawapayConfig, PawapayConfigError, PAWAPAY_MARKETS, supportedMarkets } from '../src/payments/pawapay/config';
import { PawapayClient } from '../src/payments/pawapay/client';
import { mapCountryToISO3 } from '../src/payments/pawapay/mapping';
import { paymentReturnBaseUrl } from '../src/payments/returnUrl';
import { pool } from '../src/db/pool';

let fatal = false;
const ok = (msg: string) => console.log(`  OK   ${msg}`);
const warn = (msg: string) => console.log(`  WARN ${msg}`);
const fail = (msg: string) => { fatal = true; console.log(`  FAIL ${msg}`); };

async function main() {
  console.log('PawaPay readiness check');

  let cfg;
  try {
    cfg = getPawapayConfig();
    ok(`config (${cfg.environment}, ${cfg.baseUrl})`);
  } catch (error) {
    fail(error instanceof PawapayConfigError ? error.code : (error as Error).message);
    process.exitCode = 1;
    return;
  }

  const isProd = process.env.NODE_ENV === 'production';
  if (cfg.verifyCallbacks) ok('vérification des callbacks signés activée');
  else if (isProd) fail('callbacks signés requis en production');
  else warn('callbacks non vérifiés (sandbox/dev) — activer PAWAPAY_VERIFY_CALLBACKS=true');
  if (!cfg.applyEvents) warn('PAYMENTS_APPLY_EVENTS != true : les webhooks sont ignorés');
  else ok('traitement des webhooks activé');

  const returnUrl = paymentReturnBaseUrl();
  if (isProd && !returnUrl.startsWith('https://')) fail(`PAYMENTS_RETURN_BASE_URL doit être HTTPS (${returnUrl})`);
  else ok(`URL de retour: ${returnUrl}`);

  const client = new PawapayClient(cfg);
  for (const market of supportedMarkets()) {
    const iso3 = mapCountryToISO3(market);
    for (const op of ['DEPOSIT', 'PAYOUT'] as const) {
      try {
        const conf = await client.getActiveConf(iso3, op);
        const providers = conf.countries?.[0]?.providers ?? [];
        ok(`${market} ${op}: ${providers.length} opérateur(s)`);
      } catch (error) {
        fail(`${market} ${op}: ${(error as Error).message.slice(0, 120)}`);
      }
    }
  }
  for (const market of Object.keys(PAWAPAY_MARKETS)) {
    if (!supportedMarkets().includes(market as any)) warn(`${market}: paiement en ligne désactivé`);
  }

  try {
    const r = await pool.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema='public' AND table_name IN ('payments','payment_refunds','payment_payouts','driver_payouts')`
    );
    const found = new Set(r.rows.map((x: any) => x.table_name));
    for (const t of ['payments', 'payment_refunds', 'payment_payouts', 'driver_payouts']) {
      if (found.has(t)) ok(`table ${t}`); else fail(`table ${t} manquante`);
    }
  } catch (error) {
    fail(`base de données: ${(error as Error).message.slice(0, 120)}`);
  }

  console.log(fatal ? '\nRésultat: PAS PRÊT' : '\nRésultat: PRÊT');
  if (fatal) process.exitCode = 1;
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
