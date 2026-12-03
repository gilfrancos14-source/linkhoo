import { supabaseAdmin } from '../config/supabase';

/**
 * Résout un contact partenaire pour le gérant principal authentifié.
 *
 * - `null` / `undefined` : aucun partenaire demandé ;
 * - `undefined` (retour) : le partenaire n'appartient pas à ce gérant → refus ;
 * - sinon l'id du partenaire.
 *
 * Le numéro du partenaire n'est jamais lu ici : cette fonction ne renvoie
 * qu'un identifiant, afin que la relation reste privée.
 */
export async function resolveManagedPartnerId(
  partnerId: string | null | undefined,
  managerId: string,
): Promise<string | null | undefined> {
  if (!partnerId) return null;
  const { data, error } = await supabaseAdmin
    .from('partners')
    .select('id')
    .eq('id', partnerId)
    .eq('manager_id', managerId)
    .maybeSingle();
  if (error) throw error;
  return data ? (data.id as string) : undefined;
}
