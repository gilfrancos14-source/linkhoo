/**
 * Configuration des paiements CinetPay.
 *
 * Deux couches distinctes, comme pour pawaPay :
 *   1. `CINETPAY_MARKETS` : marchés / devises / moyens de paiement ;
 *   2. `getCinetpayConfig()` : secrets et réglages lus dans l'environnement.
 *
 * Aucune clé n'est jamais exposée au front.
 */

import { MARKET_CODES, type MarketCode } from '../../config/markets';
import type { CinetpayConfig, CinetpayCurrency } from './types';
import { getProviderConfig } from '../../config/paymentProviders';

export type { MarketCode, CinetpayCurrency };

export type CinetpayPaymentMethod = 'mobile_money' | 'bank_transfer';

export interface MarketPaymentConfig {
  readonly currency: CinetpayCurrency;
  readonly methods: readonly CinetpayPaymentMethod[];
  /**
   * Opérateurs indicatifs du marché. CinetPay choisit dynamiquement les canaux
   * côté checkout ; une liste vide signifie qu'aucun opérateur n'est activé
   * pour ce marché et le marché est donc considéré non supporté.
   */
  readonly providers: readonly string[];
  readonly onlinePaymentEnabled: boolean;
}

export const CINETPAY_MARKETS: Record<MarketCode, MarketPaymentConfig> = {
  CI: { currency: 'XOF', methods: ['mobile_money'], providers: ['ORANGEMONEY','MTNMOMO','WAVE','MOOVMONEY'], onlinePaymentEnabled: true },
  BJ: { currency: 'XOF', methods: ['mobile_money'], providers: ['MTNMOMO','MOOVMONEY'], onlinePaymentEnabled: true },
  SN: { currency: 'XOF', methods: ['mobile_money'], providers: ['ORANGEMONEY','WAVE','FREEMONEY'], onlinePaymentEnabled: true },
  TG: { currency: 'XOF', methods: ['mobile_money'], providers: ['TMONEY','MOOVMONEY'], onlinePaymentEnabled: true },
  CM: { currency: 'XAF', methods: ['mobile_money'], providers: ['ORANGEMONEY','MTNMOMO'], onlinePaymentEnabled: true },
  BF: { currency: 'XOF', methods: ['mobile_money'], providers: ['ORANGEMONEY','MOOVMONEY'], onlinePaymentEnabled: true },
  CG: { currency: 'XAF', methods: [], providers: [], onlinePaymentEnabled: false },
  GA: { currency: 'XAF', methods: [], providers: [], onlinePaymentEnabled: false },
  GN: { currency: 'GNF', methods: ['mobile_money'], providers: ['ORANGEMONEY','MTNMOMO'], onlinePaymentEnabled: true },
  ML: { currency: 'XOF', methods: ['mobile_money'], providers: ['ORANGEMONEY','MOOVMONEY'], onlinePaymentEnabled: true },
  // NE n'a aucun opérateur CinetPay activé : le marché reste hors paiement en ligne.
  NE: { currency: 'XOF', methods: ['mobile_money'], providers: [], onlinePaymentEnabled: false },
  CD: { currency: 'CDF', methods: ['mobile_money'], providers: ['ORANGEMONEY','MPESA','AIRTELMONEY'], onlinePaymentEnabled: true },
};

export type CinetpayConfigErrorCode =
  | 'CINETPAY_NOT_CONFIGURED'
  | 'CINETPAY_INVALID_ENV'
  | 'CINETPAY_SANDBOX_IN_PRODUCTION'
  | 'MARKET_NOT_SUPPORTED'
  | 'FX_RATE_MISSING'
  | 'RETURN_URL_NOT_HTTPS'
  | 'AMOUNT_OUT_OF_RANGE'
  | 'CHECKOUT_PERSIST_FAILED'
  | 'CINETPAY_REJECTED';

export class CinetpayConfigError extends Error {
  readonly code: CinetpayConfigErrorCode;
  constructor(code: CinetpayConfigErrorCode, message: string) {
    super(message);
    this.name = 'CinetpayConfigError';
    this.code = code;
  }
}

export function getMarketPaymentConfig(market: MarketCode): MarketPaymentConfig {
  return CINETPAY_MARKETS[market];
}

export function isMarketSupported(market: MarketCode): boolean {
  const config = CINETPAY_MARKETS[market];
  return (
    config.onlinePaymentEnabled &&
    config.methods.length > 0 &&
    config.providers.length > 0
  );
}

export function supportedMarkets(): MarketCode[] {
  return MARKET_CODES.filter(isMarketSupported);
}

function parseInteger(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  const rounded = Math.trunc(parsed);
  if (rounded < min || rounded > max) return fallback;
  return rounded;
}

function readEnvironment(
  raw: string | undefined,
): CinetpayConfig['environment'] {
  const value = (raw || 'sandbox').trim().toLowerCase();
  if (value === 'production' || value === 'live' || value === 'prod') return 'production';
  if (value === 'sandbox' || value === 'test') return 'sandbox';
  throw new CinetpayConfigError(
    'CINETPAY_INVALID_ENV',
    `CINETPAY_ENV invalide ("${raw}") : attendu "sandbox" ou "production".`,
  );
}

export function getCinetpayConfig(env: NodeJS.ProcessEnv = process.env): CinetpayConfig {
  const apiKey = env.CINETPAY_API_KEY?.trim();
  const siteId = env.CINETPAY_SITE_ID?.trim();
  const secretKey = env.CINETPAY_SECRET_KEY?.trim();
  if (!apiKey || !siteId || !secretKey) {
    throw new CinetpayConfigError(
      'CINETPAY_NOT_CONFIGURED',
      'CINETPAY_API_KEY, CINETPAY_SITE_ID et CINETPAY_SECRET_KEY sont requis pour CinetPay.',
    );
  }

  const environment = readEnvironment(env.CINETPAY_ENV);
  const isProduction = env.NODE_ENV === 'production';
  if (isProduction && environment === 'sandbox') {
    throw new CinetpayConfigError(
      'CINETPAY_SANDBOX_IN_PRODUCTION',
      'CINETPAY_ENV=sandbox est interdit en production : utilisez CINETPAY_ENV=production.',
    );
  }

  const baseUrl = (
    env.CINETPAY_BASE_URL?.trim() || 'https://api-checkout.cinetpay.com'
  ).replace(/\/+$/, '');
  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('protocole invalide');
    }
    if (isProduction && /(^|\.)sandbox\./.test(parsed.hostname)) {
      throw new CinetpayConfigError(
        'CINETPAY_SANDBOX_IN_PRODUCTION',
        `CINETPAY_BASE_URL pointe vers le sandbox (${baseUrl}) en production.`,
      );
    }
  } catch (error) {
    if (error instanceof CinetpayConfigError) throw error;
    throw new CinetpayConfigError(
      'CINETPAY_INVALID_ENV',
      `CINETPAY_BASE_URL invalide : ${baseUrl}`,
    );
  }

  return {
    apiKey,
    siteId,
    secretKey,
    baseUrl,
    environment,
    timeoutMs: parseInteger(env.CINETPAY_TIMEOUT_MS, 15000, 1000, 60000),
    applyEvents: env.PAYMENTS_APPLY_EVENTS === 'true',
  };
}

export async function resolveCinetpayConfig(env: NodeJS.ProcessEnv = process.env): Promise<CinetpayConfig> {
  try {
    const db = await getProviderConfig<Record<string, any>>('cinetpay', true);
    if (db && db.apiKey && db.siteId && db.secretKey) {
      const environment = readEnvironment(String(db.env || 'sandbox'));
      const isProduction = env.NODE_ENV === 'production';
      if (isProduction && environment === 'sandbox') {
        throw new CinetpayConfigError(
          'CINETPAY_SANDBOX_IN_PRODUCTION',
          'CINETPAY_ENV=sandbox est interdit en production : utilisez CINETPAY_ENV=production.',
        );
      }
      const baseUrl = (String(db.baseUrl || 'https://api-checkout.cinetpay.com')).replace(/\/+$/, '');
      return {
        apiKey: String(db.apiKey),
        siteId: String(db.siteId),
        secretKey: String(db.secretKey),
        baseUrl,
        environment,
        timeoutMs: parseInteger(String(db.timeoutMs ?? ''), 15000, 1000, 60000),
        applyEvents: db.applyEvents !== false,
      };
    }
  } catch (error) {
    // Une config DB explicitement invalide doit remonter ; une erreur de
    // lecture DB n'est pas un « pas de config » et ne doit pas retomber
    // silencieusement sur l'environnement.
    if (error instanceof CinetpayConfigError) throw error;
    throw error;
  }
  return getCinetpayConfig(env);
}
