/**
 * Règle no-show (décision métier du 21/12/2026).
 *
 * Un client réserve une chambre pour une date d'arrivée donnée. S'il ne se
 * présente jamais, le gérant peut le signaler en no-show à partir de
 * `date_debut + 24 h` (avec un motif obligatoire). Politique retenue : le
 * versement du gérant est maintenu (la nuit a été bloquée et n'a pas pu être
 * revendue), le séjour n'est pas remboursé, et le client peut contester auprès
 * du support.
 *
 * Comme pour l'annulation client (`payments/cancellation.ts`), `date_debut`
 * est stockée en date seule (`AAAA-MM-JJ`) : le délai est calculé sur minuit
 * UTC tant que le fuseau du marché n'est pas modélisé (P2.2).
 */

export const NO_SHOW_DELAY_HOURS = 24;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Date/heure (UTC) à partir de laquelle le no-show peut être constaté. */
export function noShowEligibleAt(dateDebut: string | null | undefined): Date | null {
  if (!dateDebut || !DATE_RE.test(dateDebut)) return null;
  const arrival = new Date(`${dateDebut}T00:00:00.000Z`);
  if (Number.isNaN(arrival.getTime())) return null;
  return new Date(arrival.getTime() + NO_SHOW_DELAY_HOURS * 60 * 60 * 1000);
}

/** Vrai si le délai de 24 h après l'arrivée prévue est écoulé. */
export function canMarkNoShow(
  dateDebut: string | null | undefined,
  now: Date = new Date(),
): boolean {
  const eligibleAt = noShowEligibleAt(dateDebut);
  if (!eligibleAt) return false;
  return eligibleAt.getTime() <= now.getTime();
}

/** Échéance au format ISO, pour l'API. */
export function noShowEligibleAtIso(dateDebut: string | null | undefined): string | null {
  return noShowEligibleAt(dateDebut)?.toISOString() ?? null;
}

export const NO_SHOW_TOO_EARLY_MESSAGE =
  `Le no-show ne peut être constaté qu'au moins ${NO_SHOW_DELAY_HOURS} h après la date d'arrivée prévue.`;
