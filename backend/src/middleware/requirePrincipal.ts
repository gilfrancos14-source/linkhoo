import { Request, Response } from 'express';
import { supabaseAdmin } from '../config/supabase';

/**
 * Réserve une action au gérant principal.
 *
 * Le numéro d'un partenaire et la liste des contacts sont des données privées :
 * ils ne doivent jamais être accessibles à un gérant classique ni au public.
 * Retourne le Clerk id du principal, ou `null` si la réponse d'erreur a déjà
 * été envoyée.
 */
export async function requirePrincipal(req: Request, res: Response): Promise<string | null> {
  const userId = req.auth?.userId;
  if (!userId) {
    res.status(401).json({ error: 'Non autorisé' });
    return null;
  }
  const { data, error } = await supabaseAdmin
    .from('gerants')
    .select('id')
    .eq('clerk_user_id', userId)
    .eq('is_principal', true)
    .maybeSingle();
  if (error) {
    res.status(500).json({ error: 'Erreur interne du serveur' });
    return null;
  }
  if (!data) {
    res.status(403).json({ error: 'Accès réservé au gérant principal' });
    return null;
  }
  return userId;
}
