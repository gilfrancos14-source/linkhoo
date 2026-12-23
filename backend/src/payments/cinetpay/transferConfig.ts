/**
 * Configuration des transferts CinetPay (remboursements, reversements, retraits).
 *
 * Client dédié à l'API de transfert /v1 distincte de l'API checkout.
 * Deux couches de configuration, comme pour le checkout :
 *   1. config admin (`payment_provider_configs.config.transfer`) ;
 *   2. variables d'environnement `CINETPAY_TRANSFER_*`.
 */

import { getProviderConfig } from '../../config/paymentProviders';

export type CinetpayTransferEnvironment = 'sandbox' | 'production';

export interface CinetpayTransferConfig {
  readonly apiKey: string;
  readonly password: string; // Mot de passe API transfert
  readonly baseUrl: string;
  readonly environment: CinetpayTransferEnvironment;
  readonly timeoutMs: number;
}

export type CinetpayTransferErrorCode =
  | 'CINETPAY_TRANSFER_NOT_CONFIGURED'
  | 'CINETPAY_TRANSFER_INVALID_ENV'
  | 'CINETPAY_TRANSFER_INVALID_BASE_URL'
  | 'CINETPAY_TRANSFER_SANDBOX_IN_PRODUCTION'
  | 'INVALID_CREDENTIALS'
  | 'INVALID_AMOUNT'
  | 'INVALID_PHONE'
  | 'INSUFFICIENT_BALANCE'
  | 'OPERATOR_NOT_AVAILABLE'
  | 'AMOUNT_TOO_SMALL'
  | 'AMOUNT_TOO_LARGE'
  | 'PHONE_NOT_PARTICULAR'
  | 'JSON_PARSE_ERROR'
  | 'DATA_NOT_VALID'
  | 'PHONE_NOT_MY_CONTACT'
  | 'MISSING_NOTIFY_URL'
  | 'PHONE_ALREADY_MY_CONTACT'
  | 'CLIENT_TRANSACTION_ID_EXIST'
  | 'NOT_FOUND'
  | 'UNEXPECTED_ERROR'
  | 'IP_NOT_ALLOWED'
  | 'OPERATION_ERROR';

export class CinetpayTransferConfigError extends Error {
  readonly code: CinetpayTransferErrorCode;
  constructor(code: CinetpayTransferErrorCode, message: string) {
    super(message);
    this.name = 'CinetpayTransferConfigError';
    this.code = code;
  }
}

function readTransferEnvironment(
  raw: string | undefined,
): CinetpayTransferEnvironment {
  const value = (raw || 'sandbox').trim().toLowerCase();
  if (value === 'production' || value === 'live' || value === 'prod') return 'production';
  if (value === 'sandbox' || value === 'test') return 'sandbox';
  throw new CinetpayTransferConfigError(
    'CINETPAY_TRANSFER_INVALID_ENV',
    `CINETPAY_TRANSFER_ENV invalide ("${raw}") : attendu "sandbox" ou "production".`,
  );
}

/** L'ancien défaut admin pointait sans `/v1` : on normalise ce cas connu. */
function normalizeTransferBaseUrl(raw: string | undefined): string {
  const value = (raw?.trim() || 'https://client.cinetpay.com/v1').replace(/\/+$/, '');
  return value === 'https://client.cinetpay.com' ? `${value}/v1` : value;
}

function buildTransferConfig(input: {
  apiKey: string | undefined;
  password: string | undefined;
  environmentRaw: string | undefined;
  baseUrlRaw: string | undefined;
  timeoutMsRaw: string | number | undefined;
  nodeEnv: string | undefined;
}): CinetpayTransferConfig {
  const apiKey = input.apiKey?.trim();
  const password = input.password?.trim();

  if (!apiKey || !password) {
    throw new CinetpayTransferConfigError(
      'CINETPAY_TRANSFER_NOT_CONFIGURED',
      'CINETPAY_TRANSFER_API_KEY et CINETPAY_TRANSFER_PASSWORD sont requis pour les transferts CinetPay.',
    );
  }

  const environment = readTransferEnvironment(input.environmentRaw);
  const isProduction = input.nodeEnv === 'production';
  if (isProduction && environment === 'sandbox') {
    throw new CinetpayTransferConfigError(
      'CINETPAY_TRANSFER_SANDBOX_IN_PRODUCTION',
      'CINETPAY_TRANSFER_ENV=sandbox est interdit en production : utilisez CINETPAY_TRANSFER_ENV=production.',
    );
  }

  const baseUrl = normalizeTransferBaseUrl(input.baseUrlRaw);

  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('protocole invalide');
    }
    if (isProduction && /(^|\.)sandbox\./.test(parsed.hostname)) {
      throw new CinetpayTransferConfigError(
        'CINETPAY_TRANSFER_SANDBOX_IN_PRODUCTION',
        `CINETPAY_TRANSFER_BASE_URL pointe vers le sandbox (${baseUrl}) en production.`,
      );
    }
  } catch (error) {
    if (error instanceof CinetpayTransferConfigError) throw error;
    throw new CinetpayTransferConfigError(
      'CINETPAY_TRANSFER_INVALID_BASE_URL',
      `CINETPAY_TRANSFER_BASE_URL invalide : ${baseUrl}`,
    );
  }

  const parsedTimeout = Number(input.timeoutMsRaw);
  const timeoutMs =
    Number.isFinite(parsedTimeout) && parsedTimeout >= 1000 && parsedTimeout <= 60000
      ? Math.trunc(parsedTimeout)
      : 15000;

  return {
    apiKey,
    password,
    baseUrl,
    environment,
    timeoutMs,
  };
}

export function getCinetpayTransferConfig(env: NodeJS.ProcessEnv = process.env): CinetpayTransferConfig {
  return buildTransferConfig({
    apiKey: env.CINETPAY_TRANSFER_API_KEY,
    password: env.CINETPAY_TRANSFER_PASSWORD,
    environmentRaw: env.CINETPAY_TRANSFER_ENV,
    baseUrlRaw: env.CINETPAY_TRANSFER_BASE_URL,
    timeoutMsRaw: env.CINETPAY_TRANSFER_TIMEOUT_MS,
    nodeEnv: env.NODE_ENV,
  });
}

/**
 * Résout la config transfert depuis la DB (si renseignée) puis l'env.
 * La config admin est prioritaire champ par champ ; comme pour le checkout,
 * une config DB incomplète/erronée retombe sur l'env sans être ignorée si
 * elle est explicite.
 */
export async function resolveCinetpayTransferConfig(
  env: NodeJS.ProcessEnv = process.env,
): Promise<CinetpayTransferConfig> {
  try {
    const db = await getProviderConfig<Record<string, any>>('cinetpay', true);
    const tr = (db?.transfer as Record<string, any> | undefined) ?? {};
    const apiKey = String(tr.apiKey || '').trim() || env.CINETPAY_TRANSFER_API_KEY;
    const password = String(tr.password || '').trim() || env.CINETPAY_TRANSFER_PASSWORD;
    if (apiKey && password) {
      return buildTransferConfig({
        apiKey,
        password,
        environmentRaw: String(tr.env || db?.env || env.CINETPAY_TRANSFER_ENV || 'sandbox'),
        baseUrlRaw: tr.baseUrl || env.CINETPAY_TRANSFER_BASE_URL,
        timeoutMsRaw: tr.timeoutMs ?? env.CINETPAY_TRANSFER_TIMEOUT_MS,
        nodeEnv: env.NODE_ENV,
      });
    }
  } catch (error) {
    if (error instanceof CinetpayTransferConfigError) throw error;
    throw error;
  }
  return getCinetpayTransferConfig(env);
}
