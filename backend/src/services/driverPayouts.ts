/**
 * Driver payout (taxi) - settings, balance, and PawaPay withdrawals.
 *
 * Drivers earn money from completed missions (credited to drivers.balance).
 * They can configure a mobile-money destination and request withdrawals via PawaPay.
 *
 * This is intentionally separate from the gerant (reservation) payout system,
 * which is modeled around reservations/gerants in the database.
 */
import { randomBytes } from 'node:crypto';
import { pool, getPool } from '../db/pool';
import { PawapayConfigError, PAWAPAY_MARKETS, resolvePawapayConfig } from '../payments/pawapay/config';
import { CinetpayConfigError, resolveCinetpayConfig } from '../payments/cinetpay/config';
import { CinetpayTransferClient } from '../payments/cinetpay/transferClient';
import { CinetpayTransferApiError } from '../payments/cinetpay/transferClient';
import { PawapayApiError, PawapayClient } from '../payments/pawapay/client';
import { formatPhoneNumberForPawapay } from '../payments/pawapay/markets';
import { createPayoutId } from '../payments/pawapay/utils';
import type { PawapayCurrency } from '../payments/pawapay/types';
import { PaymentServiceError } from '../payments/errors';
import { isPawapayProvider, resolvePaymentProvider } from '../payments/provider';
import { validateTransferAmount, formatPhoneNumberForTransfer, generateClientTransactionId, handleTokenRefresh } from '../payments/cinetpay/transfers';

export type DriverPayoutStatus = 'scheduled' | 'processing' | 'paid' | 'failed' | 'canceled';

export interface DriverPayoutSettings {
  driver_id: string;
  market: string;
  payout_method: 'mobile_money' | null;
  payout_phone: string | null;
  payout_provider: string | null;
  payout_holder_name: string | null;
  payout_verified_at: string | null;
}

export interface DriverPayoutRow {
  id: string;
  reference: string;
  driver_id: string;
  market: string;
  gross_amount: number | string;
  net_amount: number | string;
  currency: string;
  provider_transfer_id: string | null;
  destination_type: string;
  destination_phone: string | null;
  destination_provider: string | null;
  destination_holder_name: string | null;
  status: DriverPayoutStatus;
  failure_code: string | null;
  failure_message: string | null;
  requested_at: string;
  scheduled_for: string;
  paid_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface DriverBalance {
  currency: string;
  earned: number;     // current wallet balance (credited from completed missions)
  available: number;  // earned - pending withdrawals
  pending: number;
  paid: number;
  last_payout_at: string | null;
}

function toAmount(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0;
}

function newReference(now: Date = new Date()): string {
  return `DOUT-${now.getTime().toString(36).toUpperCase()}-${randomBytes(4).toString('hex').toUpperCase()}`;
}

function getCurrencyForMarket(market: string): PawapayCurrency {
  const cfg = PAWAPAY_MARKETS[market as keyof typeof PAWAPAY_MARKETS];
  return (cfg?.currency ?? 'XOF') as PawapayCurrency;
}

export function missingDriverPayoutFields(settings: DriverPayoutSettings): string[] {
  const missing: string[] = [];
  if (!settings.payout_method) {
    missing.push('method');
    return missing;
  }
  if (settings.payout_method === 'mobile_money') {
    if (!settings.payout_phone?.trim()) missing.push('phone');
    if (!settings.payout_provider?.trim()) missing.push('provider');
  }
  if (!settings.payout_holder_name?.trim()) missing.push('holder_name');
  if (!settings.payout_verified_at) missing.push('verification');
  return missing;
}

export function hasValidDriverPayoutDestination(settings: DriverPayoutSettings): boolean {
  // Une modification remet payout_verified_at à NULL : aucun retrait tant que
  // le back-office n'a pas re-vérifié la destination (même règle que les gérants).
  if (!settings.payout_verified_at) return false;
  if (settings.payout_method !== 'mobile_money') return false;
  if (!settings.payout_phone?.trim() || !settings.payout_holder_name?.trim()) return false;
  const provider = settings.payout_provider?.trim().toUpperCase();
  if (!provider) return false;
  const market = (settings.market || 'CI') as keyof typeof PAWAPAY_MARKETS;
  const allowed = PAWAPAY_MARKETS[market]?.providers ?? [];
  if (!allowed.includes(provider)) return false;
  try {
    formatPhoneNumberForPawapay(settings.payout_phone, market);
  } catch {
    return false;
  }
  return true;
}

export async function getDriverPayoutSettings(driverId: string): Promise<DriverPayoutSettings | null> {
  const r = await pool.query(
    `SELECT id as driver_id, COALESCE(market,'CI') as market, payout_method, payout_phone, payout_provider, payout_holder_name, payout_verified_at
     FROM drivers WHERE id = $1`,
    [driverId]
  );
  if (r.rows.length === 0) return null;
  return r.rows[0] as DriverPayoutSettings;
}

export async function saveDriverPayoutSettings(
  driverId: string,
  input: {
    method: 'mobile_money';
    phone?: string | null;
    provider?: string | null;
    holder_name?: string | null;
    market?: string | null;
  }
): Promise<DriverPayoutSettings> {
  const market = (input.market || 'CI').toUpperCase();
  const method = input.method;
  const phone = input.phone?.trim() || null;
  const provider = input.provider?.trim().toUpperCase() || null;
  const holder = input.holder_name?.trim() || null;

  // basic provider validation for market
  const marketCfg = PAWAPAY_MARKETS[market as keyof typeof PAWAPAY_MARKETS];
  if (!marketCfg) {
    throw new PaymentServiceError('MARKET_NOT_SUPPORTED', `Marché non supporté: ${market}`, 400);
  }
  if (provider && !(marketCfg.providers as readonly string[]).includes(provider)) {
    throw new PaymentServiceError('MARKET_NOT_SUPPORTED', `Opérateur ${provider} non supporté pour ${market}`, 400);
  }
  if (phone) {
    // validate format early
    try {
      formatPhoneNumberForPawapay(phone, market as keyof typeof PAWAPAY_MARKETS);
    } catch {
      throw new PaymentServiceError('PAYOUT_AMOUNT_INVALID', 'Numéro de téléphone invalide pour le marché sélectionné.', 400);
    }
  }

  const r = await pool.query(
    `UPDATE drivers
     SET market = $1,
         payout_method = $2,
         payout_phone = $3,
         payout_provider = $4,
         payout_holder_name = $5,
         payout_verified_at = NULL,
         updated_at = now()
     WHERE id = $6
     RETURNING id as driver_id, COALESCE(market,'CI') as market, payout_method, payout_phone, payout_provider, payout_holder_name, payout_verified_at`,
    [market, method, phone, provider, holder, driverId]
  );
  if (r.rows.length === 0) {
    throw new PaymentServiceError('PAYOUT_NOT_FOUND', 'Chauffeur introuvable.', 404);
  }
  return r.rows[0] as DriverPayoutSettings;
}

export async function computeDriverBalance(driverId: string, queryClient?: any): Promise<DriverBalance> {
  const q = queryClient ?? pool;
  const driverRes = await q.query(
    `SELECT COALESCE(balance,0) as balance, COALESCE(market,'CI') as market FROM drivers WHERE id = $1`,
    [driverId]
  );
  if (driverRes.rows.length === 0) {
    throw new PaymentServiceError('PAYOUT_NOT_FOUND', 'Chauffeur introuvable.', 404);
  }
  const earned = toAmount(driverRes.rows[0].balance);
  const market = String(driverRes.rows[0].market || 'CI');
  const currency = getCurrencyForMarket(market);

  const payoutsRes = await q.query(
    `SELECT net_amount, currency, status, paid_at
     FROM driver_payouts
     WHERE driver_id = $1 AND status IN ('scheduled','processing','paid')`,
    [driverId]
  );

  let pending = 0;
  let paid = 0;
  let lastPayoutAt: string | null = null;
  for (const row of payoutsRes.rows as any[]) {
    const amount = toAmount(row.net_amount);
    if (row.status === 'paid') {
      paid += amount;
      if (row.paid_at && (!lastPayoutAt || row.paid_at > lastPayoutAt)) lastPayoutAt = row.paid_at;
    } else {
      pending += amount;
    }
  }

  return {
    currency,
    earned,
    available: Math.max(0, earned - pending - paid),
    pending,
    paid,
    last_payout_at: lastPayoutAt,
  };
}

export async function listDriverPayouts(driverId: string, limit = 50): Promise<DriverPayoutRow[]> {
  const r = await pool.query(
    `SELECT * FROM driver_payouts WHERE driver_id = $1 ORDER BY created_at DESC LIMIT $2`,
    [driverId, Math.min(Math.max(limit, 1), 200)]
  );
  return r.rows as DriverPayoutRow[];
}

function isDefinitivePawapayError(error: unknown): boolean {
  return (
    error instanceof PawapayConfigError ||
    (error instanceof PawapayApiError && error.statusCode >= 400 && error.statusCode < 500)
  );
}

async function processCinetpayDriverPayout(payout: DriverPayoutRow, settings: DriverPayoutSettings): Promise<void> {
  let transferClient: any = null;
  try {
    // Valide le montant pour le marché
    const { valid, error: amountError } = validateTransferAmount(
      payout.market as any,
      Number(payout.net_amount),
    );

    if (!valid) {
      throw new PaymentServiceError('PAYOUT_AMOUNT_INVALID', `Montant invalide pour ce march?: ${amountError || 'invalide'}`, 400);
    }

    // Formate le numéro de téléphone
    const { prefix, phone, error: phoneError } = formatPhoneNumberForTransfer(
      settings.payout_phone!,
      payout.market as any,
    );

    if (phoneError) {
      throw new PaymentServiceError('PAYOUT_DETAILS_INCOMPLETE', `Formatage du numéro de téléphone échoué : ${phoneError}`, 400);
    }

    // Récupère la configuration CinetPay
    await resolveCinetpayConfig();
    const dbCfg = await (await import('../config/paymentProviders')).getProviderConfig<Record<string, any>>('cinetpay', true);
    const tr = (dbCfg?.transfer as any) || {};
    transferClient = new (CinetpayTransferClient as any)({
      apiKey: tr.apiKey || process.env.CINETPAY_TRANSFER_API_KEY || '',
      password: tr.password || process.env.CINETPAY_TRANSFER_PASSWORD || '',
      baseUrl: tr.baseUrl || process.env.CINETPAY_TRANSFER_BASE_URL || 'https://client.cinetpay.com',
      timeoutMs: Number(tr.timeoutMs || process.env.CINETPAY_TRANSFER_TIMEOUT_MS || 15000),
    });

    // Ajoute le contact si nécessaire
    await transferClient.addContact([{
      prefix,
      phone,
      name: settings.payout_holder_name || 'Chauffeur',
      surname: '',
      email: '',
    }]);

    // Envoie le retrait
    const sendResponse = await transferClient.sendMoney({
      contacts: [{
        prefix,
        phone,
        amount: Number(payout.net_amount),
        client_transaction_id: generateClientTransactionId('DOUT'),
      }],
    });

    // Extrait l'ID de transaction provider
    const providerTransferId = sendResponse.data[0]?.transaction_id || '';

    // Met à jour le retrait dans la base de données
    await pool.query(
      `UPDATE driver_payouts 
       SET status='processing', provider_transfer_id=$2, failure_code=NULL, failure_message=NULL, updated_at=now() 
       WHERE id=$1 AND status <> 'paid'`,
      [payout.id, providerTransferId]
    );
  } catch (error) {
    // Si c'est une erreur CinetPay, on gère le rafraîchissement du token
    if (error instanceof CinetpayTransferApiError) {
      const shouldRetry = await handleTokenRefresh(transferClient, error);
      if (shouldRetry) {
        // On retente une fois
        return processCinetpayDriverPayout(payout, settings);
      }
    }

    const definitive =
      error instanceof CinetpayConfigError ||
      (error instanceof CinetpayTransferApiError &&
        error.statusCode !== null &&
        error.statusCode >= 400 &&
        error.statusCode < 500);

    if (!definitive) {
      await pool.query(
        `UPDATE driver_payouts 
         SET status='processing', failure_code='unconfirmed', failure_message=$2, updated_at=now() 
         WHERE id=$1 AND status <> 'paid'`,
        [payout.id, (error instanceof Error ? error.message : 'Issue incertaine').slice(0, 500)]
      );
      return;
    }

    await pool.query(
      `UPDATE driver_payouts 
       SET status='failed', failure_code=$2, failure_message=$3, updated_at=now() 
       WHERE id=$1 AND status <> 'paid'`,
      [payout.id, 'cinetpay_refused', (error instanceof Error ? error.message : 'Retrait refusé par CinetPay').slice(0, 500)]
    );
  }
}

export async function requestDriverWithdrawal(driverId: string, amount?: number): Promise<{ payout: DriverPayoutRow; balance: DriverBalance; }> {
  const settings = await getDriverPayoutSettings(driverId);
  if (!settings) {
    throw new PaymentServiceError('PAYOUT_NOT_FOUND', 'Chauffeur introuvable.', 404);
  }
  if (!hasValidDriverPayoutDestination(settings)) {
    throw new PaymentServiceError(
      'PAYOUT_DETAILS_INCOMPLETE',
      'Complétez vos coordonnées de reversement avant de demander un retrait.',
      400,
      { missing_fields: missingDriverPayoutFields(settings) }
    );
  }


  // Solde + retrait actif + insertion dans UNE transaction : deux retraits
  // concurrents ne peuvent pas passer le même solde disponible.
  const dbClient = await getPool().connect();
  let payout!: DriverPayoutRow;
  let balance!: DriverBalance;
  let requested!: number;
  try {
    await dbClient.query('BEGIN');
    balance = await computeDriverBalance(driverId, dbClient);
    if (balance.available <= 0) {
      throw new PaymentServiceError('PAYOUT_NOTHING_TO_WITHDRAW', 'Aucun montant disponible pour le moment.', 400);
    }
    requested = amount === undefined ? balance.available : Math.trunc(amount);
    if (!Number.isFinite(requested) || requested <= 0 || requested > balance.available) {
      throw new PaymentServiceError(
        'PAYOUT_AMOUNT_INVALID',
        `Le montant doit être compris entre 1 et ${balance.available} ${balance.currency}.`,
        400,
        { available: balance.available, currency: balance.currency }
      );
    }
    const active = await dbClient.query(
      `SELECT id FROM driver_payouts WHERE driver_id = $1 AND status IN ('scheduled','processing') LIMIT 1`,
      [driverId]
    );
    if (active.rows.length > 0) {
      throw new PaymentServiceError('PAYOUT_WITHDRAWAL_PENDING', 'Un retrait est déjà en cours de traitement.', 409);
    }
    const now = new Date();
    const insert = await dbClient.query(
      `INSERT INTO driver_payouts (
        reference, driver_id, market, gross_amount, net_amount, currency,
        destination_type, destination_phone, destination_provider, destination_holder_name,
        status, requested_at, scheduled_for
      ) VALUES ($1,$2,$3,$4,$5,$6,'mobile_money',$7,$8,$9,'scheduled',$10,$10)
      RETURNING *`,
      [
        newReference(now),
        driverId,
        settings.market || 'CI',
        requested,
        requested,
        balance.currency,
        settings.payout_phone,
        settings.payout_provider,
        settings.payout_holder_name,
        now.toISOString(),
      ]
    );
    payout = insert.rows[0] as DriverPayoutRow;
    await dbClient.query('COMMIT');
  } catch (err: any) {
    await dbClient.query('ROLLBACK').catch(() => undefined);
    // Index partiel uq_driver_payouts_active : un doublon concurrent = retrait déjà en cours.
    if (err?.code === '23505') {
      throw new PaymentServiceError('PAYOUT_WITHDRAWAL_PENDING', 'Un retrait est déjà en cours de traitement.', 409);
    }
    throw err;
  } finally {
    dbClient.release();
  }
  const { currency } = balance;
  const driverMarket = ((settings as any).market || 'CI').toUpperCase();

  // Attempt immediate send (best-effort). If config/network is uncertain,
  // the row remains scheduled/processing with failure_code for later reconciliation.
  try {
    if (resolvePaymentProvider(driverMarket as any) === 'cinetpay') {
      // Traite les retraits CinetPay
      await processCinetpayDriverPayout(payout, settings);
    } else {
      // Traite les retraits PawaPay
      const config = await resolvePawapayConfig();
      const client = new PawapayClient(config);
      const payoutId = createPayoutId();
      // mark processing before network call
      await pool.query(
        `UPDATE driver_payouts SET status='processing', provider_transfer_id=$2, failure_code=NULL, failure_message=NULL, updated_at=now() WHERE id=$1 AND status='scheduled'`,
        [payout.id, payoutId]
      );

      const response = await client.createPayout({
        payoutId,
        amount: requested.toFixed(0),
        currency: currency as PawapayCurrency,
        recipient: {
          type: 'MMO',
          accountDetails: {
            phoneNumber: formatPhoneNumberForPawapay(settings.payout_phone!, (settings.market || 'CI') as any),
            provider: settings.payout_provider!.trim().toUpperCase(),
          },
        },
        metadata: [{ driverId: String(driverId).slice(0, 200) }, { payoutRef: payout.reference.slice(0, 200) }],
      });

      if (response.status === 'ACCEPTED' || response.status === 'DUPLICATE_IGNORED') {
        // PawaPay accepted/duplicate: keep processing; final state will come from status checks/reconcile.
        await pool.query(
          `UPDATE driver_payouts SET provider_transfer_id=$2, status='processing', updated_at=now() WHERE id=$1`,
          [payout.id, payoutId]
        );
        // opportunistic status check
        try {
          const lookup = await client.getPayoutStatus(payoutId);
          if (lookup.status === 'FOUND') {
            if (lookup.data.status === 'COMPLETED') {
              await pool.query(`UPDATE driver_payouts SET status='paid', paid_at=now(), failure_code=NULL, failure_message=NULL, updated_at=now() WHERE id=$1 AND status <> 'paid'`, [payout.id]);
            } else if (lookup.data.status === 'FAILED' || lookup.data.status === 'REJECTED') {
              await pool.query(`UPDATE driver_payouts SET status='failed', failure_code=$2, failure_message=$3, updated_at=now() WHERE id=$1 AND status <> 'paid'`, [payout.id, String(lookup.data.status).toLowerCase(), (lookup.data.failureReason?.failureMessage || 'Reversement refusé par pawaPay.').slice(0, 500)]);
            }
          }
        } catch {
          // ignore - reconcile later
        }
      } else {
        // REJECTED
        await pool.query(
          `UPDATE driver_payouts SET status='failed', failure_code='rejected', failure_message=$2, updated_at=now() WHERE id=$1 AND status <> 'paid'`,
          [payout.id, (response.failureReason?.failureMessage || 'Reversement rejeté par pawaPay.').slice(0, 500)]
        );
      }
    }
  } catch (err) {
    if (resolvePaymentProvider(driverMarket as any) === 'cinetpay') {
      // Erreur CinetPay déjà gérée dans processCinetpayDriverPayout
    } else if (isDefinitivePawapayError(err)) {
      await pool.query(
        `UPDATE driver_payouts SET status='failed', failure_code=$2, failure_message=$3, updated_at=now() WHERE id=$1 AND status <> 'paid'`,
        [payout.id, err instanceof PawapayApiError ? 'pawapay_refused' : 'pawapay_config', ((err as Error).message || 'Reversement refusé.').slice(0, 500)]
      );
    } else {
      // uncertain: keep processing/scheduled for manual/retry handling
      await pool.query(
        `UPDATE driver_payouts SET status='processing', failure_code='unconfirmed', failure_message=$2, updated_at=now() WHERE id=$1 AND status <> 'paid'`,
        [payout.id, ((err as Error).message || 'Issue incertaine').slice(0, 500)]
      );
    }
  }

  const fresh = await pool.query('SELECT * FROM driver_payouts WHERE id = $1', [payout.id]);
  return { payout: (fresh.rows[0] as DriverPayoutRow) ?? payout, balance: await computeDriverBalance(driverId) };
}


export interface DriverPayoutReconcileResult {
  readonly skipped: boolean;
  readonly checked: number;
  readonly updated: number;
  readonly requeued: number;
}

/**
 * Clôt les retraits chauffeur restés `processing` (même filet de sécurité que
 * le circuit gérant). À appeler depuis l'ordonnanceur de paiements.
 */
export async function reconcileDriverPayoutsPawapay(now: Date = new Date()): Promise<DriverPayoutReconcileResult> {
  if (!isPawapayProvider()) return { skipped: true, checked: 0, updated: 0, requeued: 0 };
  try {
    await resolvePawapayConfig();
  } catch (err) {
    if (err instanceof PawapayConfigError) return { skipped: true, checked: 0, updated: 0, requeued: 0 };
    throw err;
  }

  const cutoff = new Date(now.getTime() - 10 * 60 * 1000).toISOString();
  const r = await pool.query(
    `SELECT * FROM driver_payouts
     WHERE status = 'processing' AND updated_at < $1
     ORDER BY updated_at ASC LIMIT 50`,
    [cutoff]
  );
  const rows = r.rows as DriverPayoutRow[];
  let updated = 0;
  let requeued = 0;
  const client = new PawapayClient(await resolvePawapayConfig());

  for (const payout of rows) {
    if (!payout.provider_transfer_id) {
      const age = now.getTime() - new Date(payout.updated_at).getTime();
      if (age >= 60 * 60 * 1000) {
        await pool.query(
          `UPDATE driver_payouts
           SET status='scheduled', failure_code='unconfirmed',
               failure_message='Aucun identifiant pawaPay : nouvel essai programme.',
               updated_at=now() WHERE id=$1 AND status='processing'`,
          [payout.id]
        );
        requeued += 1;
      }
      continue;
    }
    try {
      const lookup = await client.getPayoutStatus(payout.provider_transfer_id);
      if (lookup.status !== 'FOUND') continue;
      if (lookup.data.status === 'COMPLETED') {
        await pool.query(
          `UPDATE driver_payouts
           SET status='paid', paid_at=now(), failure_code=NULL, failure_message=NULL, updated_at=now()
           WHERE id=$1 AND status <> 'paid'`,
          [payout.id]
        );
        updated += 1;
      } else if (lookup.data.status === 'FAILED' || lookup.data.status === 'REJECTED') {
        await pool.query(
          `UPDATE driver_payouts SET status='failed', failure_code=$2, failure_message=$3, updated_at=now()
           WHERE id=$1 AND status <> 'paid'`,
          [payout.id, String(lookup.data.status).toLowerCase(), (lookup.data.failureReason?.failureMessage || 'Reversement refuse par pawaPay.').slice(0, 500)]
        );
        updated += 1;
      }
    } catch (err) {
      console.warn('[driver-payout:reconcile] ', payout.reference, (err as Error).message);
    }
  }
  return { skipped: false, checked: rows.length, updated, requeued };
}


/** Validation back-office de la destination de retrait d'un chauffeur. */
export async function setDriverPayoutVerification(driverId: string, verified: boolean): Promise<DriverPayoutSettings> {
  if (verified) {
    const settings = await getDriverPayoutSettings(driverId);
    if (!settings) throw new PaymentServiceError('PAYOUT_NOT_FOUND', 'Chauffeur introuvable.', 404);
    const asVerified = { ...settings, payout_verified_at: new Date().toISOString() };
    if (!hasValidDriverPayoutDestination(asVerified)) {
      throw new PaymentServiceError(
        'PAYOUT_DETAILS_INCOMPLETE',
        `Coordonnées incomplètes : ${missingDriverPayoutFields(asVerified).filter((f) => f !== 'verification').join(', ')}.`,
        400,
      );
    }
  }
  const r = await pool.query(
    `UPDATE drivers
     SET payout_verified_at = $2, updated_at = now()
     WHERE id = $1
     RETURNING id as driver_id, COALESCE(market,'CI') as market, payout_method, payout_phone, payout_provider, payout_holder_name, payout_verified_at`,
    [driverId, verified ? new Date().toISOString() : null],
  );
  if (r.rows.length === 0) throw new PaymentServiceError('PAYOUT_NOT_FOUND', 'Chauffeur introuvable.', 404);
  return r.rows[0] as DriverPayoutSettings;
}
