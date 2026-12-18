import { MARKET_CODES, type MarketCode } from '../../config/markets';
import type { CinetpayConfig, CinetpayCurrency } from './types';

export type { MarketCode, CinetpayCurrency };

export type CinetpayPaymentMethod = 'mobile_money' | 'bank_transfer';

export interface MarketPaymentConfig {
  readonly currency: CinetpayCurrency;
  readonly methods: readonly CinetpayPaymentMethod[];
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
  NE: { currency: 'XOF', methods: ['mobile_money'], providers: [], onlinePaymentEnabled: true },
  CD: { currency: 'CDF', methods: ['mobile_money'], providers: ['ORANGEMONEY','MPESA','AIRTELMONEY'], onlinePaymentEnabled: true },
};

export class CinetpayConfigError extends Error {
  readonly code: string;
  constructor(code: string, message: string) { super(message); this.name='CinetpayConfigError'; this.code=code; }
}

export function getMarketPaymentConfig(market: MarketCode): MarketPaymentConfig { return CINETPAY_MARKETS[market]; }
export function isMarketSupported(market: MarketCode): boolean {
  const c = CINETPAY_MARKETS[market];
  return c.onlinePaymentEnabled && c.methods.length > 0;
}
export function supportedMarkets(): MarketCode[] { return MARKET_CODES.filter(isMarketSupported); }

function parseInteger(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  const rounded = Math.trunc(parsed);
  if (rounded < min || rounded > max) return fallback;
  return rounded;
}

export function getCinetpayConfig(env: NodeJS.ProcessEnv = process.env): CinetpayConfig {
  const apiKey = env.CINETPAY_API_KEY?.trim();
  const siteId = env.CINETPAY_SITE_ID?.trim();
  const secretKey = env.CINETPAY_SECRET_KEY?.trim();
  if (!apiKey || !siteId) {
    throw new CinetpayConfigError('CINETPAY_NOT_CONFIGURED', 'CINETPAY_API_KEY et CINETPAY_SITE_ID sont requis.');
  }
  const environment = (env.CINETPAY_ENV || 'sandbox').trim().toLowerCase() === 'production' ? 'production' : 'sandbox';
  const baseUrl = (env.CINETPAY_BASE_URL?.trim() || 'https://api-checkout.cinetpay.com').replace(/\/+$/, '');
  return {
    apiKey,
    siteId,
    secretKey: secretKey || '',
    baseUrl,
    environment,
    timeoutMs: parseInteger(env.CINETPAY_TIMEOUT_MS, 15000, 1000, 60000),
    applyEvents: env.PAYMENTS_APPLY_EVENTS === 'true',
  };
}
