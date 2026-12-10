import { Request, Response, NextFunction } from 'express';
import { verifyTokenSync } from '../utils/jwt';

/**
 * Auth dédiée aux chauffeurs (JWT émis par /api/drivers/login*).
 * Aucune identité n'est acceptée depuis le body/query : elle vient toujours du token.
 */
export type DriverAuthRole = 'driver' | 'driver_registration';

export interface DriverIdentity {
  id: string;
  role: DriverAuthRole;
}

function readToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (auth?.startsWith('Bearer ')) return auth.slice(7);
  const q = req.query.token;
  return typeof q === 'string' && q ? q : null;
}

function authenticate(expectedRole: DriverAuthRole) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const token = readToken(req);
    if (!token) {
      res.status(401).json({ error: 'Driver authentication required' });
      return;
    }
    try {
      const decoded = verifyTokenSync(token);
      if (decoded?.role !== expectedRole || typeof decoded.id !== 'string' || !decoded.id) {
        res.status(403).json({ error: 'Invalid driver identity' });
        return;
      }
      (req as any).driverAuth = { id: decoded.id, role: expectedRole } satisfies DriverIdentity;
      next();
    } catch {
      res.status(401).json({ error: 'Invalid or expired driver token' });
    }
  };
}

/** Chauffeur vérifié/actif : endpoints métier (missions, solde, retrait, GPS). */
export const requireDriverAuth = authenticate('driver');
/** Inscription en cours : étapes 2 et 3 uniquement. */
export const requireDriverRegistrationAuth = authenticate('driver_registration');

/**
 * Lecture du suivi : soit un chauffeur (JWT driver), soit un client (Clerk).
 * Les deux identités sont vérifiées ; aucune identité bodies/query n'est acceptée.
 */
export async function requireDriverOrClerkAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const token = readToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  try {
    const decoded = verifyTokenSync(token);
    if (decoded?.role === 'driver' && typeof decoded.id === 'string' && decoded.id) {
      (req as any).driverAuth = { id: decoded.id, role: 'driver' } satisfies DriverIdentity;
      next();
      return;
    }
  } catch {
    // not a driver JWT - try Clerk
  }
  try {
    const { verifyToken } = await import('@clerk/backend');
    const payload = await verifyToken(token, {
      secretKey: process.env.CLERK_SECRET_KEY!,
      clockSkewInMs: 60_000,
    });
    req.auth = { userId: payload.sub, sessionId: payload.sid, sessionClaims: payload } as any;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
  }
}

export function getDriverIdentity(req: Request): DriverIdentity | null {
  return (req as any).driverAuth ?? null;
}

/**
 * REST chat : l'expéditeur déclaré doit correspondre à l'identité authentifiée.
 * - driver : JWT driver
 * - client : token Clerk (l'id métier est résolu depuis `clients.clerk_user_id`)
 */
export async function requireChatActor(req: Request, res: Response, next: NextFunction): Promise<void> {
  const actorType = req.body?.senderType ?? req.body?.userType ?? req.query.userType;
  const actorId = req.body?.senderId ?? req.body?.userId ?? req.query.userId;
  const token = readToken(req);
  if (!token || !actorId || (actorType !== 'driver' && actorType !== 'client')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  if (actorType === 'driver') {
    try {
      const decoded = verifyTokenSync(token);
      if (decoded?.role === 'driver' && decoded.id === actorId) return next();
    } catch { /* invalid */ }
    res.status(403).json({ error: 'Invalid driver identity' });
    return;
  }
  try {
    const { verifyToken } = await import('@clerk/backend');
    const payload = await verifyToken(token, { secretKey: process.env.CLERK_SECRET_KEY!, clockSkewInMs: 60_000 });
    const { pool } = await import('../db/pool');
    const r = await pool.query('SELECT id FROM clients WHERE clerk_user_id = $1', [payload.sub]);
    if (r.rows.length > 0 && String(r.rows[0].id) === String(actorId)) return next();
  } catch { /* invalid */ }
  res.status(403).json({ error: 'Invalid client identity' });
}
