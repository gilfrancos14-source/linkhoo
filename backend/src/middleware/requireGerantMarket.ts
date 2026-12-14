import { Request, Response } from 'express';
import { supabaseAdmin } from '../config/supabase';

export type PrincipalScope = 'none' | 'market' | 'global';

export async function requireGerantMarket(
  req: Request,
  res: Response,
  opts: { requireVerified?: boolean } = {},
): Promise<{ market: string; userId: string; isPrincipal: boolean; principalScope: PrincipalScope } | null> {
  const requireVerified = opts.requireVerified !== false;
  const authUserId = req.auth?.userId;
  if (!authUserId) {
    res.status(401).json({ error: 'Non autorisé' });
    return null;
  }
  const { data: gerant, error } = await supabaseAdmin
    .from('gerants')
    .select('market, is_verified, is_principal, principal_scope')
    .eq('clerk_user_id', authUserId)
    .maybeSingle();
  if (error) {
    // Panne base de données : 500, pour ne pas la présenter comme un refus.
    res.status(500).json({ error: 'Erreur interne du serveur' });
    return null;
  }
  if (!gerant || (requireVerified && !gerant.is_verified)) {
    res.status(403).json({ error: 'Seuls les gérants vérifiés peuvent effectuer cette action' });
    return null;
  }
  const principalScope: PrincipalScope =
    gerant.principal_scope === 'global' || gerant.principal_scope === 'market'
      ? gerant.principal_scope
      : gerant.is_principal
        ? 'global'
        : 'none';
  return {
    market: gerant.market,
    userId: authUserId,
    isPrincipal: principalScope !== 'none',
    principalScope,
  };
}
