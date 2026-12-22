import jwt, { type SignOptions } from 'jsonwebtoken';

/**
 * Rôles émis par notre propre JWT (hors Clerk).
 * Ceux-ci sont signés avec `DRIVER_JWT_SECRET` : secret dédié chauffeur,
 * isolé du secret admin. Tout le reste (admin, etc.) utilise `ADMIN_JWT_SECRET`.
 */
const DRIVER_JWT_ROLES: readonly string[] = ['driver', 'driver_registration', 'driver_refresh'];

function secretForPayload(payload: Record<string, any>): string {
  const isDriverToken = payload?.role !== undefined && DRIVER_JWT_ROLES.includes(payload.role);
  const envName = isDriverToken ? 'DRIVER_JWT_SECRET' : 'ADMIN_JWT_SECRET';
  const secret = process.env[envName];
  if (!secret) {
    throw new Error(`${envName} environment variable is required`);
  }
  return secret;
}

function secretForToken(token: string): string {
  const decoded = jwt.decode(token) as Record<string, any> | null;
  return secretForPayload(decoded ?? {});
}

function sign(payload: Record<string, any>, expiresIn: string): string {
  const secret = secretForPayload(payload);
  return jwt.sign(payload, secret, { expiresIn: expiresIn as SignOptions['expiresIn'] });
}

/**
 * Generate a JWT token
 * @param payload - Payload to include in the token
 * @param expiresIn - Expiration time (default: '24h')
 * @returns string - JWT token
 */
export function createToken(payload: Record<string, any>, expiresIn: string = '24h'): string {
  return sign(payload, expiresIn);
}

/**
 * Verify a JWT token
 * @param token - JWT token to verify
 * @returns Promise<Record<string, any>> - Decoded payload
 */
export function verifyToken(token: string): Promise<Record<string, any>> {
  return new Promise((resolve, reject) => {
    jwt.verify(token, secretForToken(token), (err, decoded) => {
      if (err) {
        reject(err);
      } else {
        resolve(decoded as Record<string, any>);
      }
    });
  });
}

/**
 * Decode a JWT token without verifying it
 * @param token - JWT token to decode
 * @returns Record<string, any> | null - Decoded payload
 */
export function decodeToken(token: string): Record<string, any> | null {
  try {
    return jwt.decode(token) as Record<string, any> | null;
  } catch {
    return null;
  }
}

/**
 * Verify a JWT token synchronously (for middleware/WS handlers that cannot await).
 * Throws when the token is invalid or expired.
 */
export function verifyTokenSync(token: string): Record<string, any> {
  return jwt.verify(token, secretForToken(token)) as Record<string, any>;
}

/**
 * Generate a refresh token
 * @param payload - Payload to include in the token
 * @returns string - Refresh token
 */
export function createRefreshToken(payload: Record<string, any>): string {
  const secret = secretForPayload(payload);
  return jwt.sign(payload, secret, { expiresIn: '7d' as SignOptions['expiresIn'] });
}

/**
 * Verify a refresh token
 * @param token - Refresh token to verify
 * @returns Promise<Record<string, any>> - Decoded payload
 */
export function verifyRefreshToken(token: string): Promise<Record<string, any>> {
  return new Promise((resolve, reject) => {
    jwt.verify(token, secretForToken(token), (err, decoded) => {
      if (err) {
        reject(err);
      } else {
        resolve(decoded as Record<string, any>);
      }
    });
  });
}
