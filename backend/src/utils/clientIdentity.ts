/**
 * Identité du client exposée au gérant.
 *
 * Règle produit : le gérant voit le nom et l'e-mail du client (utile pour
 * gérer sa réservation) mais **jamais son numéro de téléphone**. Les routes
 * admin conservent le numéro, elles ne passent pas par ce masquage.
 *
 * Un seul helper pour les trois réponses gérant (liste des réservations,
 * décision sur une réservation, notifications) : une porte posée trois fois
 * finirait par diverger.
 */
export function hideClientPhone<T extends Record<string, unknown>>(row: T): T {
  const masked: Record<string, unknown> = { ...row };
  delete masked.client_phone;
  return masked as T;
}
