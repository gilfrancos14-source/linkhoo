import { describe, expect, it } from 'vitest';
import { generateIdempotencyKeyHash, isValidIdempotencyKey } from './idempotency';

describe('idempotency utils', () => {
  it('validates uuid keys', () => {
    expect(isValidIdempotencyKey('550e8400-e29b-41d4-a716-446655440000')).toBe(true);
    expect(isValidIdempotencyKey('not-a-uuid')).toBe(false);
    expect(isValidIdempotencyKey('')).toBe(false);
    expect(isValidIdempotencyKey(undefined)).toBe(false);
  });

  it('builds a stable hash scoped by user + key + endpoint', () => {
    const a = generateIdempotencyKeyHash('u1', 'k1', '/api/taxi-bookings/create-mission');
    const b = generateIdempotencyKeyHash('u1', 'k1', '/api/taxi-bookings/create-mission');
    const c = generateIdempotencyKeyHash('u2', 'k1', '/api/taxi-bookings/create-mission');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^[a-f0-9]{64}$/);
  });
});
