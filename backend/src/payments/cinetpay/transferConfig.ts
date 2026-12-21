/**
 * Configuration des transferts CinetPay (remboursements, reversements, retraits).
 *
 * Client dédié à l'API de transfert /v1 distincte de l'API checkout.
 */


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

export function getCinetpayTransferConfig(env: NodeJS.ProcessEnv = process.env): CinetpayTransferConfig {
  const apiKey = env.CINETPAY_TRANSFER_API_KEY?.trim();
  const password = env.CINETPAY_TRANSFER_PASSWORD?.trim();
  
  if (!apiKey || !password) {
    throw new CinetpayTransferConfigError(
      'CINETPAY_TRANSFER_NOT_CONFIGURED',
      'CINETPAY_TRANSFER_API_KEY et CINETPAY_TRANSFER_PASSWORD sont requis pour les transferts CinetPay.',
    );
  }

  const environment = readTransferEnvironment(env.CINETPAY_TRANSFER_ENV);
  const isProduction = env.NODE_ENV === 'production';
  if (isProduction && environment === 'sandbox') {
    throw new CinetpayTransferConfigError(
      'CINETPAY_TRANSFER_SANDBOX_IN_PRODUCTION',
      'CINETPAY_TRANSFER_ENV=sandbox est interdit en production : utilisez CINETPAY_TRANSFER_ENV=production.',
    );
  }

  const baseUrl = (
    env.CINETPAY_TRANSFER_BASE_URL?.trim() || 'https://client.cinetpay.com/v1'
  ).replace(/\/+$/, '');
  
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

  return {
    apiKey,
    password,
    baseUrl,
    environment,
    timeoutMs: Number(env.CINETPAY_TRANSFER_TIMEOUT_MS) || 15000,
  };
}