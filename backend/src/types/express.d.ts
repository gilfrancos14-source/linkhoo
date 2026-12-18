/**
 * Déclaration globale unique des propriétés métier attachées à `Request`.
 *
 * Ce fichier est un module (il exporte), le `declare global` ci-dessous étend donc
 * `Express.Request` pour l'ensemble du programme compilé (tsconfig.json et
 * tsconfig.test.json incluent tous les fichiers de `src`). Aucune autre
 * déclaration globale ne doit être ajoutée ailleurs (sinon risque de conflit
 * TS2717).
 */

export interface RequestAuthInfo {
  userId: string;
  sessionId?: string;
  sessionClaims?: unknown;
}

export interface RequestAdminInfo {
  adminId: string;
  email: string;
}

/** Permissions de l'admin authentifié, lues en base puis cachées sur la requête. */
export interface RequestAdminPerms {
  isSuper: boolean;
  perms: Set<string>;
}

export interface RequestActor {
  type: ActorType;
  id: string;
  clerkUserId?: string;
  email?: string;
}

export type ActorType = 'client' | 'gerant' | 'admin' | 'chauffeur';

export interface RawBodyRequest {
  rawBody?: string;
}

declare global {
  namespace Express {
    interface Request {
      auth?: RequestAuthInfo;
      admin?: RequestAdminInfo;
      adminPerms?: RequestAdminPerms;
      actor?: RequestActor;
      rawBody?: string;
    }
  }
}
