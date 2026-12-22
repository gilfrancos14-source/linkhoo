import crypto from 'node:crypto';
import { pool } from '../db/pool';
import { createRefreshToken, verifyRefreshToken } from '../utils/jwt';

const REFRESH_TTL_DAYS = 30;

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export async function issueDriverRefreshToken(driverId: string) {
  const jti = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000);
  const refreshToken = createRefreshToken({ id: driverId, role: 'driver_refresh', jti });
  const tokenHash = hashToken(refreshToken);
  const res = await pool.query(
    `INSERT INTO driver_refresh_tokens (id, driver_id, token_hash, expires_at)
     VALUES ($1, $2, $3, $4)
     RETURNING id`,
    [jti, driverId, tokenHash, expiresAt.toISOString()]
  );
  return { refreshToken, refreshTokenId: String(res.rows[0].id), expiresAt: expiresAt.toISOString() };
}

export async function rotateDriverRefreshToken(refreshToken: string) {
  let decoded: Record<string, any>;
  try {
    decoded = await verifyRefreshToken(refreshToken);
  } catch {
    return { ok: false as const, error: 'invalid_or_expired' as const };
  }
  if (decoded?.role !== 'driver_refresh' || typeof decoded?.id !== 'string' || typeof decoded?.jti !== 'string') {
    return { ok: false as const, error: 'invalid_or_expired' as const };
  }
  const tokenHash = hashToken(refreshToken);

  // Claim atomically to prevent concurrent refresh races.
  const claimed = await pool.query(
    `UPDATE driver_refresh_tokens
        SET last_used_at = now()
      WHERE token_hash = $1
        AND revoked_at IS NULL
        AND replaced_by_token_id IS NULL
        AND expires_at > now()
      RETURNING id, driver_id`,
    [tokenHash]
  );
  const row = claimed.rows[0];
  if (!row) {
    // Reuse/invalid/expired/revoked: if token existed but was already rotated, revoke active tokens for safety.
    const existing = await pool.query(
      `SELECT id, driver_id, revoked_at, replaced_by_token_id, expires_at FROM driver_refresh_tokens WHERE token_hash = $1 LIMIT 1`,
      [tokenHash]
    );
    const ex = existing.rows[0];
    if (ex?.replaced_by_token_id) {
      await pool.query(
        `UPDATE driver_refresh_tokens SET revoked_at = now() WHERE driver_id = $1 AND revoked_at IS NULL`,
        [String(ex.driver_id)]
      );
      return { ok: false as const, error: 'revoked' as const };
    }
    return { ok: false as const, error: 'invalid_or_expired' as const };
  }
  if (String(row.driver_id) !== String(decoded.id)) return { ok: false as const, error: 'invalid_or_expired' as const };

  const next = await issueDriverRefreshToken(String(row.driver_id));
  const revoked = await pool.query(
    `UPDATE driver_refresh_tokens
        SET revoked_at = now(), replaced_by_token_id = $2
      WHERE id = $1 AND revoked_at IS NULL AND replaced_by_token_id IS NULL
      RETURNING id`,
    [row.id, next.refreshTokenId]
  );
  if (revoked.rowCount === 0) {
    // Lost race after claim window; invalidate newly issued token.
    await pool.query(`UPDATE driver_refresh_tokens SET revoked_at = now() WHERE id = $1`, [next.refreshTokenId]);
    return { ok: false as const, error: 'revoked' as const };
  }
  return { ok: true as const, driverId: String(row.driver_id), ...next };
}

export async function revokeDriverRefreshToken(refreshToken: string) {
  const tokenHash = hashToken(refreshToken);
  await pool.query(
    `UPDATE driver_refresh_tokens SET revoked_at = now(), last_used_at = now()
      WHERE token_hash = $1 AND revoked_at IS NULL`,
    [tokenHash]
  );
}
