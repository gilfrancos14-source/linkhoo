/**
 * Commission taxi (décision métier du 21/12/2026) : 15 % du tarif de la course
 * sont retenus par la plateforme ; le chauffeur est crédité du net.
 *
 * Le calcul s'applique au montant brut encaissé (`missions.price`) au moment
 * du crédit du chauffeur (fin de course, ou webhook de paiement tardif après
 * complétion). L'arrondi au franc est attribué à la plateforme : le chauffeur
 * reçoit toujours `gross - commission`, sans centime perdu ni dupliqué.
 */
export const TAXI_COMMISSION_PERCENT = 15;

export interface TaxiEarning {
  /** Montant brut de la course (ce que le client a payé). */
  readonly gross: number;
  /** Pourcentage de commission appliqué (traçabilité). */
  readonly commissionPercent: number;
  /** Part retenue par la plateforme. */
  readonly commission: number;
  /** Montant net crédité sur le solde du chauffeur. */
  readonly driverEarning: number;
}

/** Calcule la commission plateforme et le net chauffeur sur un tarif taxi. */
export function computeTaxiEarning(amount: number | string | null | undefined): TaxiEarning {
  const parsed = Number(amount ?? 0);
  const gross = Number.isFinite(parsed) ? Math.max(0, Math.trunc(parsed)) : 0;
  const commission =
    gross > 0 ? Math.min(gross, Math.round((gross * TAXI_COMMISSION_PERCENT) / 100)) : 0;
  return {
    gross,
    commissionPercent: TAXI_COMMISSION_PERCENT,
    commission,
    driverEarning: gross - commission,
  };
}
