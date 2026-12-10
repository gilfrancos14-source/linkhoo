/**
 * Paiement en ligne d'une course de taxi (pawaPay, purpose `taxi`).
 *
 * Flux :
 *   1. `createTaxiMissionPayment` crée un checkout pawaPay pour la course
 *      (montant = prix estimé de la mission) et rattache la référence externe
 *      au `missions.payment_reference`.
 *   2. Le webhook pawaPay (`purpose = 'taxi'`) appelle le claim générique
 *      `payment_claim_succeeded`, puis marque la mission `is_paid = true`.
 *   3. La finalisation de mission (`go_to_destination`) ne crédite le chauffeur
 *      qu'une fois la course effectivement payée.
 */

import { supabaseAdmin } from '../config/supabase';
import { pool } from '../db/pool';
import { createCheckout } from '../payments/service/checkout';
import { getPawapayConfig, isMarketSupported } from '../payments/pawapay/config';
import { PaymentServiceError } from '../payments/errors';
import type { MarketCode } from '../config/markets';
import type { CheckoutSession } from '../payments/types';

export interface TaxiPaymentSession extends CheckoutSession {
  readonly missionId: string;
}

export async function createTaxiMissionPayment(input: {
  readonly missionId: string;
  readonly amountXof: number;
  readonly market: MarketCode;
  readonly clientId: string;
  readonly description: string;
  readonly returnPath: string;
}): Promise<TaxiPaymentSession> {
  if (!Number.isInteger(input.amountXof) || input.amountXof <= 0) {
    throw new PaymentServiceError('PAYMENT_CREATE_FAILED', 'Montant XOF invalide.', 400);
  }
  if (!isMarketSupported(input.market)) {
    throw new PaymentServiceError(
      'ONLINE_PAYMENT_DISABLED',
      `Le paiement en ligne n'est pas disponible sur le marché ${input.market}.`,
      422,
      { market: input.market },
    );
  }
  getPawapayConfig();

  const session = await createCheckout({
    purpose: 'taxi',
    market: input.market,
    amountXof: input.amountXof,
    payerType: 'client',
    clientId: input.clientId,
    description: input.description,
    returnPath: input.returnPath,
    metadata: { mission_id: input.missionId },
  });

  await pool.query(
    'UPDATE missions SET payment_reference = $1 WHERE id = $2',
    [session.reference, input.missionId],
  );

  return { ...session, missionId: input.missionId };
}

/**
 * Indique si une course de taxi a été payée (succès pawaPay). Renvoie `false`
 * si aucune référence n'est rattachée ou si le paiement n'est pas réussi.
 */
export async function isTaxiMissionPaid(missionId: string): Promise<boolean> {
  const result = await pool.query(
    'SELECT payment_reference, is_paid FROM missions WHERE id = $1',
    [missionId],
  );
  const mission = result.rows[0] as
    | { payment_reference: string | null; is_paid: boolean | null }
    | undefined;
  if (!mission || !mission.is_paid) return false;
  if (!mission.payment_reference) return false;

  const { data: payment, error: readError } = await supabaseAdmin
    .from('payments')
    .select('status')
    .eq('reference', mission.payment_reference)
    .maybeSingle();
  if (readError) throw readError;
  return (payment as { status?: string } | null)?.status === 'succeeded';
}
