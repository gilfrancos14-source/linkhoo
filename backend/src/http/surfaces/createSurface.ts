import { Router, type RequestHandler } from 'express';

/** Préfixes canoniques des surfaces par acteur. */
export const API_SURFACES = {
  public: '/api/public',
  client: '/api/client',
  gerant: '/api/gerant',
  admin: '/api/admin',
  chauffeur: '/api/chauffeur',
} as const;

export type SurfaceName = keyof typeof API_SURFACES;

export interface SurfaceMount {
  /** Préfixe relatif à la surface, ex. '/rooms'. */
  path: string;
  router: Router;
}

/**
 * Assemble une surface : un guard d'acteur unique (sauf public) puis les
 * routeurs métier. Les routeurs restent des handlers Express partagés ; la
 * surface n'est qu'un adaptateur HTTP.
 */
export function createSurface(
  guard: RequestHandler | null,
  mounts: readonly SurfaceMount[] = [],
): Router {
  const surface = Router();
  if (guard) surface.use(guard);
  for (const { path, router } of mounts) {
    surface.use(path, router);
  }
  return surface;
}
