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
import { withTransaction } from '../db/transaction';
import { PawapayConfigError, PAWAPAY_MARKETS, resolvePawapayConfig } from '../payments/pawapay/config';
import { CINETPAY_MARKETS } from '../payments/cinetpay/config';
import {
  CinetpayTransferConfigError,
  resolveCinetpayTransferConfig,
} from '../payments/cinetpay/transferConfig';
import { CinetpayTransferClient } from '../payments/cinetpay/transferClient';
import {
  CinetpayTransferApiError,
  isCinetpayTransferNotFoundError,
} from '../payments/cinetpay/transferClient';
import { PawapayApiError, PawapayClient } from '../payments/pawapay/client';
import { formatPhoneNumberForPawapay } from '../payments/pawapay/markets';
import { createPayoutId } from '../payments/pawapay/utils';
import type { PawapayCurrency } from '../payments/pawapay/types';
import { PaymentServiceError } from '../payments/errors';
import { isOnlinePaymentSupported, resolvePaymentProvider } from '../payments/provider';
import { cinetpayTransferNotifyUrl } from '../payments/returnUrl';
import {
  validateTransferAmount,
  formatPhoneNumberForTransfer,
  generateClientTransactionId,
  handleTokenRefresh,
  extractTransferStatus,
  mapCinetpayTransferStatus,
} from '../payments/cinetpay/transfers';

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

function getCurrencyForMarket(market: string): string {
  if (resolvePaymentProvider(market as any) === 'cinetpay') {
    const cfg = CINETPAY_MARKETS[market as keyof typeof CINETPAY_MARKETS];
    return cfg?.currency ?? 'XOF';
  }
  const cfg = PAWAPAY_MARKETS[market as keyof typeof PAWAPAY_MARKETS];
  return cfg?.currency ?? 'XOF';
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
  const market = settings.market as keyof typeof PAWAPAY_MARKETS;
  if (isOnlinePaymentSupported(market as any)) {
    // Validation selon le provider routé : un champ présent mais invalide
    // pour le marché doit aussi apparaître dans `missing_fields`.
    const route = resolvePaymentProvider(market);
    if (settings.payout_method === 'mobile_money' && settings.payout_provider?.trim() && !missing.includes('provider')) {
      if (route === 'pawapay') {
        const allowed = PAWAPAY_MARKETS[market]?.providers ?? [];
        if (!allowed.includes(settings.payout_provider.trim().toUpperCase())) {
          missing.push('provider');
        }
      }
    }
    if (settings.payout_method === 'mobile_money' && settings.payout_phone?.trim() && !missing.includes('phone')) {
      const phoneValid =
        route === 'cinetpay'
          ? !formatPhoneNumberForTransfer(settings.payout_phone, market).error
          : (() => {
              try {
                formatPhoneNumberForPawapay(settings.payout_phone, market);
                return true;
              } catch {
                return false;
              }
            })();
      if (!phoneValid) missing.push('phone');
    }
  } else if (!missing.includes('market')) {
    missing.push('market');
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
  if (!isOnlinePaymentSupported(market as any)) return false;

  if (resolvePaymentProvider(market as any) === 'cinetpay') {
    if (!CINETPAY_MARKETS[market]?.onlinePaymentEnabled) return false;
    // CinetPay déduit l'opérateur du numéro : on valide le format du numéro
    // avec les règles du marché CinetPay, pas la table d'opérateurs pawaPay.
    return !formatPhoneNumberForTransfer(settings.payout_phone, market as any).error;
  }

  if (!PAWAPAY_MARKETS[market]?.onlinePaymentEnabled) return false;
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

  if (!isOnlinePaymentSupported(market as any)) {
    throw new PaymentServiceError('MARKET_NOT_SUPPORTED', `Marché non supporté: ${market}`, 400);
  }
  if (!phone || !provider || !holder) {
    throw new PaymentServiceError(
      'PAYOUT_DETAILS_INCOMPLETE',
      'Numéro, opérateur et nom du titulaire sont requis.',
      400,
    );
  }

  const routeProvider = resolvePaymentProvider(market as any);
  if (routeProvider === 'cinetpay') {
    const marketCfg = CINETPAY_MARKETS[market as keyof typeof CINETPAY_MARKETS];
    if (!marketCfg || !marketCfg.onlinePaymentEnabled) {
      throw new PaymentServiceError('MARKET_NOT_SUPPORTED', `Marché non supporté: ${market}`, 400);
    }
    const formatted = formatPhoneNumberForTransfer(phone, market as any);
    if (formatted.error) {
      throw new PaymentServiceError('PAYOUT_AMOUNT_INVALID', 'Numéro de téléphone invalide pour le marché sélectionné.', 400);
    }
  } else {
    // Validation spécifique pawaPay (codes opérateurs + MSISDN).
    const marketCfg = PAWAPAY_MARKETS[market as keyof typeof PAWAPAY_MARKETS];
    if (!marketCfg || !marketCfg.onlinePaymentEnabled) {
      throw new PaymentServiceError('MARKET_NOT_SUPPORTED', `Marché non supporté: ${market}`, 400);
    }
    if (!(marketCfg.providers as readonly string[]).includes(provider)) {
      throw new PaymentServiceError('MARKET_NOT_SUPPORTED', `Opérateur ${provider} non supporté pour ${market}`, 400);
    }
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
    (error instanceof PawapayApiError &&
      error.statusCode >= 400 &&
      error.statusCode < 500 &&
      error.statusCode !== 408)
  );
}

async function processCinetpayDriverPayout(payout: DriverPayoutRow, settings: DriverPayoutSettings): Promise<void> {
  const clientTransactionId = generateClientTransactionId('DOUT');

  // Claim atomique AVANT l'appel réseau, avec l'identifiant idempotent
  // persisté : deux workers ne peuvent pas envoyer deux fois le retrait, et
  // une réponse perdue reste relisible par `client_transaction_id`.
  const claim = await pool.query(
    `UPDATE driver_payouts
     SET status='processing', provider_transfer_id=$2,
         failure_code=NULL, failure_message=NULL, updated_at=now()
     WHERE id=$1 AND status='scheduled'
     RETURNING id`,
    [payout.id, clientTransactionId]
  );
  if (claim.rows.length === 0) return;

  let transferClient: any = null;
  let lastError: unknown = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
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

      // Récupère la configuration transfert CinetPay (DB/env, avec /v1)
      transferClient = new (CinetpayTransferClient as any)(
        await resolveCinetpayTransferConfig(),
      );

      // Ajoute le contact si nécessaire
      await transferClient.addContact([{
        prefix,
        phone,
        name: settings.payout_holder_name || 'Chauffeur',
        surname: '',
        email: '',
      }]);

      // Envoie le retrait avec le même client_transaction_id en cas de retry
      const sendResponse = await transferClient.sendMoney({
        contacts: [{
          prefix,
          phone,
          amount: Number(payout.net_amount),
          notify_url: cinetpayTransferNotifyUrl(),
          client_transaction_id: clientTransactionId,
        }],
      });

      // Extrait l'ID de transaction provider (à défaut, garde le client id)
      const providerTransferId =
        sendResponse.data[0]?.transaction_id || clientTransactionId;

      // Met à jour le retrait dans la base de données
      await pool.query(
        `UPDATE driver_payouts
         SET status='processing', provider_transfer_id=$2, failure_code=NULL, failure_message=NULL, updated_at=now()
         WHERE id=$1 AND status <> 'paid'`,
        [payout.id, providerTransferId]
      );
      return;
    } catch (error) {
      // Token expiré : on rafraîchit puis on retente une fois le même envoi.
      if (error instanceof CinetpayTransferApiError && attempt === 0) {
        const shouldRetry = await handleTokenRefresh(transferClient, error);
        if (shouldRetry) continue;
      }
      lastError = error;
      break;
    }
  }

  // Une configuration CinetPay indisponible n'est pas un refus du provider :
  // le retrait reste en vol pour être repris (ne jamais le solder en échec).
  const definitive =
    (lastError instanceof PaymentServiceError &&
      lastError.status >= 400 &&
      lastError.status < 500 &&
      lastError.status !== 408) ||
    (lastError instanceof CinetpayTransferApiError &&
      lastError.statusCode !== null &&
      lastError.statusCode >= 400 &&
      lastError.statusCode < 500 &&
      lastError.statusCode !== 408);

  if (!definitive) {
    await pool.query(
      `UPDATE driver_payouts
       SET status='processing', failure_code='unconfirmed', failure_message=$2, updated_at=now()
       WHERE id=$1 AND status <> 'paid'`,
      [payout.id, (lastError instanceof Error ? lastError.message : 'Issue incertaine').slice(0, 500)]
    );
    return;
  }

  await pool.query(
    `UPDATE driver_payouts
     SET status='failed', failure_code=$2, failure_message=$3, updated_at=now()
     WHERE id=$1 AND status <> 'paid'`,
    [payout.id, 'cinetpay_refused', (lastError instanceof Error ? lastError.message : 'Retrait refusé par CinetPay').slice(0, 500)]
  );
}

/**
 * Tente l'envoi d'un retrait chauffeur `scheduled` chez le provider routé.
 *
 * Partagé entre l'envoi immédiat après la demande et le job de reprise des
 * retraits restés `scheduled`. Le statut est réclamé atomiquement avant
 * l'appel réseau : deux workers ne peuvent pas envoyer deux fois le retrait.
 */
async function runDriverPayoutSend(
  payout: DriverPayoutRow,
  settings: DriverPayoutSettings,
): Promise<void> {
  const payoutMarket = String(payout.market || settings.market || 'CI').toUpperCase();
  const route = resolvePaymentProvider(payoutMarket as any);

  try {
    if (route === 'cinetpay') {
      // `processCinetpayDriverPayout` fait son propre claim atomique et classe
      // ses refus définitifs ; une erreur qui remonte ici est technique.
      await processCinetpayDriverPayout(payout, { ...settings, market: payoutMarket });
      return;
    }

    const config = await resolvePawapayConfig();
    const client = new PawapayClient(config);
    const payoutId = createPayoutId();
    // Claim atomique scheduled → processing avant l'appel réseau.
    const claim = await pool.query(
      `UPDATE driver_payouts
       SET status='processing', provider_transfer_id=$2,
           failure_code=NULL, failure_message=NULL, updated_at=now()
       WHERE id=$1 AND status='scheduled'
       RETURNING id`,
      [payout.id, payoutId],
    );
    if (claim.rows.length === 0) return;

    const response = await client.createPayout({
      payoutId,
      amount: Number(payout.net_amount).toFixed(0),
      currency: payout.currency as PawapayCurrency,
      recipient: {
        type: 'MMO',
        accountDetails: {
          phoneNumber: formatPhoneNumberForPawapay(settings.payout_phone!, payoutMarket as any),
          provider: settings.payout_provider!.trim().toUpperCase(),
        },
      },
      metadata: [
        { driverId: String(payout.driver_id).slice(0, 200) },
        { payoutRef: payout.reference.slice(0, 200) },
      ],
    });

    if (response.status === 'ACCEPTED' || response.status === 'DUPLICATE_IGNORED') {
      // PawaPay accepted/duplicate: keep processing; final state will come from status checks/reconcile.
      await pool.query(
        `UPDATE driver_payouts SET provider_transfer_id=$2, status='processing', updated_at=now() WHERE id=$1`,
        [payout.id, payoutId],
      );
      // opportunistic status check
      try {
        const lookup = await client.getPayoutStatus(payoutId);
        if (lookup.status === 'FOUND') {
          if (lookup.data.status === 'COMPLETED') {
            await pool.query(
              `UPDATE driver_payouts SET status='paid', paid_at=now(), failure_code=NULL, failure_message=NULL, updated_at=now() WHERE id=$1 AND status <> 'paid'`,
              [payout.id],
            );
          } else if (lookup.data.status === 'FAILED' || lookup.data.status === 'REJECTED') {
            await pool.query(
              `UPDATE driver_payouts SET status='failed', failure_code=$2, failure_message=$3, updated_at=now() WHERE id=$1 AND status <> 'paid'`,
              [payout.id, String(lookup.data.status).toLowerCase(), (lookup.data.failureReason?.failureMessage || 'Reversement refusé par pawaPay.').slice(0, 500)],
            );
          }
        }
      } catch {
        // ignore - reconcile later
      }
    } else {
      // REJECTED
      await pool.query(
        `UPDATE driver_payouts SET status='failed', failure_code='rejected', failure_message=$2, updated_at=now() WHERE id=$1 AND status <> 'paid'`,
        [payout.id, (response.failureReason?.failureMessage || 'Reversement rejeté par pawaPay.').slice(0, 500)],
      );
    }
  } catch (err) {
    if (route === 'pawapay' && isDefinitivePawapayError(err)) {
      await pool.query(
        `UPDATE driver_payouts SET status='failed', failure_code=$2, failure_message=$3, updated_at=now() WHERE id=$1 AND status <> 'paid'`,
        [payout.id, err instanceof PawapayApiError ? 'pawapay_refused' : 'pawapay_config', ((err as Error).message || 'Reversement refusé.').slice(0, 500)],
      );
      return;
    }
    // Issue incertaine ou erreur technique : ne jamais solder en échec et ne
    // pas changer le statut (`scheduled` reste repris par le job, `processing`
    // par la réconciliation).
    await pool.query(
      `UPDATE driver_payouts
       SET failure_code='unconfirmed', failure_message=$2, updated_at=now()
       WHERE id=$1 AND status <> 'paid'`,
      [payout.id, ((err as Error).message || 'Issue incertaine').slice(0, 500)],
    );
  }
}

export async function requestDriverWithdrawal(driverId: string, amount?: number): Promise<{ payout: DriverPayoutRow; balance: DriverBalance; }> {
  const settings = await getDriverPayoutSettings(driverId);
  if (!settings) {
    throw new PaymentServiceError('PAYOUT_NOT_FOUND', 'Chauffeur introuvable.', 404);
  }
  if (!isOnlinePaymentSupported((settings.market || 'CI') as any)) {
    throw new PaymentServiceError(
      'MARKET_NOT_SUPPORTED',
      `Marché non supporté pour les retraits : ${settings.market}`,
      400,
    );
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
  // concurrents ne peuvent pas passer le m?me solde disponible.
  let payout!: DriverPayoutRow;
  try {
    ({ payout } = await withTransaction(getPool(), async (dbClient) => {
      const bal = await computeDriverBalance(driverId, dbClient);
      if (bal.available <= 0) {
        throw new PaymentServiceError('PAYOUT_NOTHING_TO_WITHDRAW', 'Aucun montant disponible pour le moment.', 400);
      }
      const reqAmount = amount === undefined ? bal.available : Math.trunc(amount);
      if (!Number.isFinite(reqAmount) || reqAmount <= 0 || reqAmount > bal.available) {
        throw new PaymentServiceError('PAYOUT_AMOUNT_INVALID', `Le montant doit ?tre compris entre 1 et ${bal.available} ${bal.currency}.`, 400, { available: bal.available, currency: bal.currency });
      }
      const active = await dbClient.query(`SELECT id FROM driver_payouts WHERE driver_id = $1 AND status IN ('scheduled','processing') LIMIT 1`, [driverId]);
      if (active.rows.length > 0) {
        throw new PaymentServiceError('PAYOUT_WITHDRAWAL_PENDING', 'Un retrait est d?j? en cours de traitement.', 409);
      }
      const now = new Date();
      const insert = await dbClient.query(
        `INSERT INTO driver_payouts (
          reference, driver_id, market, gross_amount, net_amount, currency,
          destination_type, destination_phone, destination_provider, destination_holder_name,
          status, requested_at, scheduled_for
        ) VALUES ($1,$2,$3,$4,$5,$6,'mobile_money',$7,$8,$9,'scheduled',$10,$10)
        RETURNING *`,
        [newReference(now), driverId, settings.market || 'CI', reqAmount, reqAmount, bal.currency, settings.payout_phone, settings.payout_provider, settings.payout_holder_name, now.toISOString()]
      );
      return { payout: insert.rows[0] as DriverPayoutRow };
    }));
  } catch (err: any) {
    // Index partiel uq_driver_payouts_active : un doublon concurrent = retrait d?j? en cours.
    if (err?.code === '23505') {
      throw new PaymentServiceError('PAYOUT_WITHDRAWAL_PENDING', 'Un retrait est d?j? en cours de traitement.', 409);
    }
    throw err;
  }
  // Attempt immediate send (best-effort). If config/network is uncertain,
  // the row remains scheduled/processing with failure_code for later retry.
  await runDriverPayoutSend(payout, settings);

  const fresh = await pool.query('SELECT * FROM driver_payouts WHERE id = $1', [payout.id]);
  return { payout: (fresh.rows[0] as DriverPayoutRow) ?? payout, balance: await computeDriverBalance(driverId) };
}


export interface DriverPayoutProcessResult {
  readonly skipped: boolean;
  readonly checked: number;
  readonly processed: number;
}

/**
 * Reprend les retraits chauffeur restés `scheduled` (échec transitoire à
 * l'envoi immédiat ou requeue après réconciliation). Sans ce job, une ligne
 * remise en `scheduled` resterait bloquée indéfiniment.
 */
export async function processScheduledDriverPayouts(
  now: Date = new Date(),
): Promise<DriverPayoutProcessResult> {
  // Grâce d'une minute : laisse l'envoi immédiat de `requestDriverWithdrawal`
  // réclamer la ligne avant que le job ne la reprenne.
  const graceCutoff = new Date(now.getTime() - 60 * 1000).toISOString();
  const r = await pool.query(
    `SELECT * FROM driver_payouts
     WHERE status = 'scheduled' AND scheduled_for <= $1 AND updated_at <= $2
     ORDER BY scheduled_for ASC LIMIT 50`,
    [now.toISOString(), graceCutoff],
  );
  const rows = r.rows as DriverPayoutRow[];
  if (rows.length === 0) return { skipped: false, checked: 0, processed: 0 };

  let processed = 0;
  for (const payout of rows) {
    const market = String(payout.market || 'CI').toUpperCase();
    if (!isOnlinePaymentSupported(market as any)) continue;

    const settings = await getDriverPayoutSettings(payout.driver_id);
    if (!settings) continue;

    const effectiveSettings: DriverPayoutSettings = { ...settings, market };
    if (!hasValidDriverPayoutDestination(effectiveSettings)) {
      await pool.query(
        `UPDATE driver_payouts
         SET failure_code='payout_details_missing',
             failure_message='Coordonnées de reversement à compléter et vérifier.',
             updated_at=now()
         WHERE id=$1 AND status='scheduled'`,
        [payout.id],
      );
      continue;
    }

    await runDriverPayoutSend({ ...payout, market }, effectiveSettings);
    processed += 1;
  }

  return { skipped: false, checked: rows.length, processed };
}

export interface DriverPayoutReconcileResult {
  readonly skipped: boolean;
  readonly checked: number;
  readonly updated: number;
  readonly requeued: number;
}

/**
 * Clôt les retraits chauffeur restés `processing`, chacun chez SON provider
 * (routage par marché) : pawaPay pour CG/GA, CinetPay pour les marchés routés
 * CinetPay. À appeler depuis l'ordonnanceur de paiements.
 */
export async function reconcileDriverPayoutsPawapay(now: Date = new Date()): Promise<DriverPayoutReconcileResult> {
  const cutoff = new Date(now.getTime() - 10 * 60 * 1000).toISOString();
  const r = await pool.query(
    `SELECT * FROM driver_payouts
     WHERE status = 'processing' AND updated_at < $1
     ORDER BY updated_at ASC LIMIT 50`,
    [cutoff]
  );
  const allRows = r.rows as DriverPayoutRow[];
  const pawapayRows = allRows.filter(
    (payout) => resolvePaymentProvider((payout.market || 'CI') as any) === 'pawapay',
  );
  const cinetpayRows = allRows.filter(
    (payout) => resolvePaymentProvider((payout.market || 'CI') as any) === 'cinetpay',
  );

  let updated = 0;
  let requeued = 0;
  let checked = 0;

  if (pawapayRows.length > 0) {
    let config;
    try {
      config = await resolvePawapayConfig();
    } catch (err) {
      if (err instanceof PawapayConfigError) config = null;
      else throw err;
    }

    if (config) {
      checked += pawapayRows.length;
      const client = new PawapayClient(config);
      for (const payout of pawapayRows) {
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
          if (lookup.status !== 'FOUND') {
            // Pas encore connu côté provider : heartbeat pour ne pas
            // re-sélectionner ce retrait à chaque passage.
            await pool.query(
              `UPDATE driver_payouts SET updated_at=now() WHERE id=$1 AND status='processing'`,
              [payout.id]
            );
            continue;
          }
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
          } else {
            await pool.query(
              `UPDATE driver_payouts SET updated_at=now() WHERE id=$1 AND status='processing'`,
              [payout.id]
            );
            updated += 1;
          }
        } catch (err) {
          console.warn('[driver-payout:reconcile] ', payout.reference, (err as Error).message);
          try {
            await pool.query(
              `UPDATE driver_payouts SET updated_at=now() WHERE id=$1 AND status='processing'`,
              [payout.id]
            );
          } catch {
            // heartbeat best-effort
          }
        }
      }
    }
  }

  if (cinetpayRows.length > 0) {
    let client: CinetpayTransferClient | null = null;
    try {
      client = new CinetpayTransferClient(await resolveCinetpayTransferConfig());
    } catch (err) {
      if (!(err instanceof CinetpayTransferConfigError)) throw err;
    }

    if (client) {
      checked += cinetpayRows.length;
      for (const payout of cinetpayRows) {
        if (!payout.provider_transfer_id) {
          const age = now.getTime() - new Date(payout.updated_at).getTime();
          if (age >= 60 * 60 * 1000) {
            await pool.query(
              `UPDATE driver_payouts
               SET status='scheduled', failure_code='unconfirmed',
                   failure_message='Aucun identifiant CinetPay : nouvel essai programme.',
                   updated_at=now() WHERE id=$1 AND status='processing'`,
              [payout.id]
            );
            requeued += 1;
          }
          continue;
        }
        try {
          // Si le transfert a été interrompu avant la réponse, l'identifiant
          // persisté est notre client_transaction_id (préfixe DOUT-) : on
          // interroge CinetPay avec ce paramètre, sinon avec transaction_id.
          const isClientTransactionId = payout.provider_transfer_id.startsWith('DOUT-');
          const check = await client.checkTransfer(
            isClientTransactionId
              ? { client_transaction_id: payout.provider_transfer_id }
              : { transaction_id: payout.provider_transfer_id },
          );
          const status = extractTransferStatus(check);
          const mapped = status ? mapCinetpayTransferStatus(status) : null;
          const resolvedTransferId =
            check.data?.[0]?.transaction_id || payout.provider_transfer_id;

          if (mapped === 'succeeded') {
            await pool.query(
              `UPDATE driver_payouts
               SET status='paid', paid_at=now(), provider_transfer_id=$2,
                   failure_code=NULL, failure_message=NULL, updated_at=now()
               WHERE id=$1 AND status <> 'paid'`,
              [payout.id, resolvedTransferId]
            );
            updated += 1;
          } else if (mapped === 'failed') {
            await pool.query(
              `UPDATE driver_payouts SET status='failed', failure_code=$2, failure_message=$3, updated_at=now()
               WHERE id=$1 AND status <> 'paid'`,
              [
                payout.id,
                (status ?? 'failed').toLowerCase(),
                `Reversement refusé par CinetPay: ${status ?? 'REJ'}`.slice(0, 500),
              ]
            );
            updated += 1;
          } else {
            // Statut en cours ou inconnu : heartbeat pour ne pas
            // re-sélectionner ce retrait à chaque passage.
            await pool.query(
              `UPDATE driver_payouts SET updated_at=now() WHERE id=$1 AND status='processing'`,
              [payout.id]
            );
            updated += 1;
          }
        } catch (err) {
          if (isCinetpayTransferNotFoundError(err)) {
            await pool.query(
              `UPDATE driver_payouts SET status='failed', failure_code=$2, failure_message=$3, updated_at=now()
               WHERE id=$1 AND status <> 'paid'`,
              [payout.id, 'payout_not_found', 'Reversement introuvable chez CinetPay.']
            );
            updated += 1;
          } else {
            console.warn('[driver-payout:reconcile:cinetpay] ', payout.reference, (err as Error).message);
            try {
              await pool.query(
                `UPDATE driver_payouts SET updated_at=now() WHERE id=$1 AND status='processing'`,
                [payout.id]
              );
            } catch {
              // heartbeat best-effort
            }
          }
        }
      }
    }
  }

  return { skipped: false, checked, updated, requeued };
}


/**
 * Retrouve un retrait chauffeur par identifiants provider.
 *
 * `provider_transfer_id` stocke l'identifiant provider après envoi, ou notre
 * `client_transaction_id` (préfixe DOUT-) tant que la réponse n'a pas été
 * persistée. On interroge donc les deux valeurs.
 */
export async function findDriverPayoutByProviderTransferIds(
  ids: Array<string | null | undefined>,
): Promise<DriverPayoutRow | null> {
  const cleaned = ids
    .map((id) => (typeof id === 'string' ? id.trim() : ''))
    .filter((id) => id.length > 0);
  if (cleaned.length === 0) return null;
  const r = await pool.query(
    `SELECT * FROM driver_payouts WHERE provider_transfer_id = ANY($1::text[]) LIMIT 1`,
    [cleaned],
  );
  return (r.rows[0] as DriverPayoutRow) ?? null;
}

/**
 * Applique le statut provider CinetPay à une ligne `driver_payouts`.
 * Idempotent : `paid` est terminal et n'est jamais rétrogradé.
 */
export async function applyDriverPayoutProviderStatus(
  payoutId: string,
  outcome: 'paid' | 'failed' | 'processing',
  detail: { providerTransferId?: string | null; failureCode?: string; failureMessage?: string } = {},
): Promise<void> {
  if (outcome === 'paid') {
    await pool.query(
      `UPDATE driver_payouts
       SET status='paid', paid_at=now(),
           provider_transfer_id=COALESCE($2, provider_transfer_id),
           failure_code=NULL, failure_message=NULL, updated_at=now()
       WHERE id=$1 AND status <> 'paid'`,
      [payoutId, detail.providerTransferId ?? null],
    );
    return;
  }

  if (outcome === 'failed') {
    await pool.query(
      `UPDATE driver_payouts
       SET status='failed', provider_transfer_id=COALESCE($4, provider_transfer_id),
           failure_code=$2, failure_message=$3, updated_at=now()
       WHERE id=$1 AND status <> 'paid'`,
      [
        payoutId,
        (detail.failureCode || 'failed').slice(0, 120),
        (detail.failureMessage || 'Retrait chauffeur échoué.').slice(0, 500),
        detail.providerTransferId ?? null,
      ],
    );
    return;
  }

  await pool.query(
    `UPDATE driver_payouts SET updated_at=now() WHERE id=$1 AND status='processing'`,
    [payoutId],
  );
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
