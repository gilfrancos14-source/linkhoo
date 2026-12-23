/**
 * Réconciliation des remboursements restés en vol.
 *
 * Les remboursements CinetPay `processing` (webhook perdu, réponse d'envoi
 * perdue) sont relus chez CinetPay via `checkTransfer` puis clos. Les lignes
 * sans identifiant provider sont reprises par `retryFailedRefunds`.
 */

import {
  reconcileProcessingCinetpayRefunds,
  type ReconcileCinetpayRefundsResult,
} from '../service/refund';

export async function reconcileRefunds(
  now: Date = new Date(),
): Promise<ReconcileCinetpayRefundsResult> {
  return reconcileProcessingCinetpayRefunds(now);
}
