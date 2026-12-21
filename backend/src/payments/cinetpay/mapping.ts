/**
 * Mapping des statuts CinetPay vers les statuts internes du grand livre.
 */
export type CinetpayMappedStatus =
  | 'pending'
  | 'succeeded'
  | 'failed'
  | 'canceled';

const ACCEPTED = new Set(['ACCEPTED']);
const CANCELED = new Set(['CANCELLED', 'CANCELED']);
const FAILED = new Set(['REFUSED', 'FAILED', 'REJECTED']);
const PENDING = new Set([
  'PENDING',
  'WAITING_FOR_CUSTOMER',
  'CREATED',
  'INITIATED',
  'PROCESSING',
  'WAITING_FOR_PAYMENT',
]);

export function normalizeCinetpayStatus(status: unknown): string {
  return String(status ?? '').trim().toUpperCase();
}

export function mapCinetpayStatus(status: unknown): CinetpayMappedStatus {
  const normalized = normalizeCinetpayStatus(status);
  if (ACCEPTED.has(normalized)) return 'succeeded';
  if (CANCELED.has(normalized)) return 'canceled';
  if (FAILED.has(normalized)) return 'failed';
  // Statuts inconnus : rester prudent, ne jamais clore un paiement.
  if (PENDING.has(normalized) || normalized === '') return 'pending';
  return 'pending';
}
