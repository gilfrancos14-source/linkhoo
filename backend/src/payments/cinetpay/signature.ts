/**
 * Vérification de la signature des notifications CinetPay.
 *
 * CinetPay envoie un header `x-token` = HMAC-SHA256 (hex) du secret
 * `CINETPAY_SECRET_KEY` sur la concaténation ordonnée des champs du payload.
 * L'ordre est imposé par CinetPay et ne doit jamais être modifié.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

export const CINETPAY_SIGNATURE_FIELDS = [
  'cpm_site_id',
  'cpm_trans_id',
  'cpm_trans_date',
  'cpm_amount',
  'cpm_currency',
  'signature',
  'payment_method',
  'cel_phone_num',
  'cpm_phone_prefixe',
  'cpm_language',
  'cpm_version',
  'cpm_payment_config',
  'cpm_page_action',
  'cpm_custom',
  'cpm_designation',
  'cpm_error_message',
] as const;

function fieldToString(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (Array.isArray(value)) return fieldToString(value[0]);
  return String(value);
}

export function buildCinetpaySignaturePayload(payload: Record<string, unknown>): string {
  return CINETPAY_SIGNATURE_FIELDS.map((field) => fieldToString(payload[field])).join('');
}

export function computeCinetpayToken(
  payload: Record<string, unknown>,
  secretKey: string,
): string {
  return createHmac('sha256', secretKey)
    .update(buildCinetpaySignaturePayload(payload))
    .digest('hex');
}

export function verifyCinetpayToken(
  payload: Record<string, unknown>,
  token: string | undefined,
  secretKey: string,
): boolean {
  if (!token || !secretKey) return false;
  const expected = computeCinetpayToken(payload, secretKey);
  const received = token.trim().toLowerCase();
  if (!/^[0-9a-f]+$/.test(received)) return false;
  const expectedBuf = Buffer.from(expected, 'utf8');
  const receivedBuf = Buffer.from(received, 'utf8');
  if (expectedBuf.length !== receivedBuf.length) return false;
  return timingSafeEqual(expectedBuf, receivedBuf);
}
