import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { dbAdmin } from '../config/db';
import type { ActorType, RequestActor } from '../types/express';
import { requireClerkAuth } from './clerkAuth';
import { getDriverIdentity, requireDriverAuth } from './driverAuth';
import { requireAdminAuth } from './requireAdminAuth';

const ROLE_LABELS: Record<ActorType, string> = {
  client: 'client',
  gerant: 'gérant',
  admin: 'admin',
  chauffeur: 'chauffeur',
};

function forbidden(res: Response, expected: ActorType, actual?: ActorType): void {
  res.status(403).json({
    error: `Accès réservé aux comptes ${ROLE_LABELS[expected]}`,
    role: expected,
    ...(actual ? { actor: actual } : {}),
  });
}

/**
 * Exécute un guard d'authentification existant puis la résolution du profil.
 * Le guard garde la main sur la réponse d'échec (401/403) : `after` n'est
 * appelé que s'il a explicitement passé la main via `next()`.
 */
function runGuard(
  guard: RequestHandler,
  req: Request,
  res: Response,
  next: NextFunction,
  after: () => void | Promise<void>,
): void {
  guard(req, res, (err?: unknown) => {
    if (err) {
      next(err);
      return;
    }
    try {
      const result = after();
      if (result && typeof (result as Promise<void>).catch === 'function') {
        (result as Promise<void>).catch(next);
      }
    } catch (error) {
      next(error);
    }
  });
}

function requireProfileActor(type: 'client' | 'gerant'): RequestHandler {
  return (req, res, next) => {
    if (req.actor) {
      if (req.actor.type === type) return next();
      return forbidden(res, type, req.actor.type);
    }

    runGuard(requireClerkAuth, req, res, next, async () => {
      const authUserId = req.auth?.userId;
      if (!authUserId) {
        res.status(401).json({ error: 'Non autorisé' });
        return;
      }

      const table = type === 'client' ? 'clients' : 'gerants';
      const { data, error } = await dbAdmin
        .from(table)
        .select('id')
        .eq('clerk_user_id', authUserId)
        .maybeSingle();
      if (error) throw error;

      if (!data) {
        res.status(403).json({
          error: `Accès réservé aux comptes ${ROLE_LABELS[type]}`,
          role: type,
        });
        return;
      }

      req.actor = {
        type,
        id: String(data.id),
        clerkUserId: authUserId,
      } satisfies RequestActor;
      next();
    });
  };
}

function requireAdminActor(): RequestHandler {
  return (req, res, next) => {
    if (req.actor) {
      if (req.actor.type === 'admin') return next();
      return forbidden(res, 'admin', req.actor.type);
    }

    runGuard(requireAdminAuth, req, res, next, () => {
      const admin = req.admin;
      if (!admin) {
        res.status(401).json({ error: 'Non autorisé' });
        return;
      }
      req.actor = {
        type: 'admin',
        id: admin.adminId,
        email: admin.email,
      } satisfies RequestActor;
      next();
    });
  };
}

function requireChauffeurActor(): RequestHandler {
  return (req, res, next) => {
    if (req.actor) {
      if (req.actor.type === 'chauffeur') return next();
      return forbidden(res, 'chauffeur', req.actor.type);
    }

    runGuard(requireDriverAuth, req, res, next, () => {
      const identity = getDriverIdentity(req);
      if (!identity) {
        res.status(401).json({ error: 'Driver authentication required' });
        return;
      }
      req.actor = {
        type: 'chauffeur',
        id: identity.id,
      } satisfies RequestActor;
      next();
    });
  };
}

/**
 * Guard unique d'une surface par acteur.
 *
 * Le rôle n'est JAMAIS lu depuis le body/query : il découle du jeton vérifié
 * (Clerk pour client/gérant, JWT admin pour admin, JWT chauffeur pour chauffeur)
 * puis de l'existence du profil en base. Le résultat est attaché à `req.actor`.
 */
export function requireActor(type: ActorType): RequestHandler {
  switch (type) {
    case 'client':
    case 'gerant':
      return requireProfileActor(type);
    case 'admin':
      return requireAdminActor();
    case 'chauffeur':
      return requireChauffeurActor();
  }
}

/** Acteur résolu par `requireActor`, ou null si la route n'est pas passée par lui. */
export function getActor(req: Request): RequestActor | null {
  return req.actor ?? null;
}
