import crypto from 'node:crypto';

/** Hash stable pour une clé d'idempotence (évite de stocker la clé brute). */
export function generateIdempotencyKeyHash(userId: string, key: string, endpoint: string): string {
  return crypto.createHash('sha256').update(`${userId}:${key}:${endpoint}`).digest('hex');
}

export function isValidIdempotencyKey(key: string | null | undefined): boolean {
  return typeof key === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key);
}