import { Request, Response } from 'express';
import { dbAdmin } from '../config/db';

/**
 * Réserve une action aux gérants principaux (global ou de marché).
 *
 * Le numéro d'un partenaire et la liste des contacts sont des données privées :
 * ils ne doivent jamais être accessibles à un gérant classique ni au public.
 * Retourne le Clerk id du principal, ou `null` si la réponse d'erreur a déjà
 * été envoyée.
 */
export async function requirePrincipal(req: Request, res: Response): Promise<string | null> {
  const userId = req.actor?.clerkUserId ?? req.auth?.userId;
  if (!userId) {
    res.status(401).json({ error: 'Non autorisé' });
    return null;
  }
  const { data, error } = await dbAdmin
    .from('gerants')
    .select('id, principal_scope, is_principal')
    .eq('clerk_user_id', userId)
    .maybeSingle();
  if (error) {
    res.status(500).json({ error: 'Erreur interne du serveur' });
    return null;
  }
  const scope = data?.principal_scope;
  const isPrincipal = scope === 'global' || scope === 'market' || data?.is_principal === true;
  if (!data || !isPrincipal) {
    res.status(403).json({ error: 'Accès réservé au gérant principal' });
    return null;
  }
  return userId;
}
