import { supabaseAdmin } from '../config/supabase';

/**
 * Vrai si l'utilisateur appelant possède un profil gérant, vérifié ou non.
 *
 * Depuis la décision produit « les gérants gèrent eux-mêmes leurs
 * réservations », la vérification n'est plus une condition d'accès : seules
 * les routes de réservation et les notifications des gérants l'utilisent, et
 * elles doivent fonctionner immédiatement après l'inscription. La propriété
 * des chambres reste vérifiée séparément côté route (`room.gerant_id`).
 *
 * Existe une fois ici et non dans les routes : plusieurs endpoints doivent
 * poser la même question, et une porte posée deux fois finit par diverger.
 */
export async function isGerantUser(authUserId: string): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from('gerants')
    .select('id')
    .eq('clerk_user_id', authUserId)
    .maybeSingle();
  return Boolean(data);
}
