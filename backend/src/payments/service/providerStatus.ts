/**
 * Lecture de l'état réel d'un paiement chez le prestataire (pawaPay ou CinetPay).
 */

import { resolvePawapayConfig } from '../pawapay/config';
import { PawapayClient } from '../pawapay/client';
import { mapPawapayStatus } from '../pawapay/mapping';
import { resolveCinetpayConfig } from '../cinetpay/config';
import { CinetpayClient } from '../cinetpay/client';
import { mapCinetpayStatus } from '../cinetpay/mapping';

export interface ProviderPayment {
  readonly id: string | null;
  readonly amount: number | null;
  readonly currency: string | null;
}

export interface ProviderPaymentLookup {
  readonly payment: ProviderPayment | null;
  readonly latestStatus: string;
}

export function providerNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.trunc(value)
    : null;
}

export function providerCurrency(value: unknown): string | null {
  return typeof value === 'string' && /^[A-Z]{3}$/.test(value) ? value : null;
}

interface LookupPaymentRow {
  provider?: string | null;
  pawapay_checkout_id?: string | null;
}

/**
 * Relit un paiement chez son prestataire et retourne le détail COMPLET s'il
 * existe. Les erreurs TECHNIQUES (DB down, config absente, réseau) remontent
 * au caller : les convertir en `failed` afficherait un paiement échoué alors
 * que le paiement est peut-être en cours, poussant l'utilisateur à recommencer
 * (double débit potentiel).
 */
export async function lookupProviderPayment(
  reference: string,
): Promise<ProviderPaymentLookup> {
  const { dbAdmin } = await import('../../config/db');

  const { data: row, error: dbError } = await dbAdmin
    .from('payments')
    .select('provider, pawapay_checkout_id')
    .eq('reference', reference)
    .maybeSingle();
  if (dbError) throw dbError;

  const provider = (row as LookupPaymentRow | null)?.provider ?? 'pawapay';
  if (provider === 'cinetpay') {
    return lookupCinetpayPayment(reference);
  }
  return lookupPawapayPayment((row as LookupPaymentRow | null)?.pawapay_checkout_id ?? null);
}

async function lookupCinetpayPayment(reference: string): Promise<ProviderPaymentLookup> {
  const client = new CinetpayClient(await resolveCinetpayConfig());
  const check = await client.checkPayment(reference);

  if (String(check.code) !== '00' || !check.data) {
    return { payment: null, latestStatus: 'pending' };
  }

  const mapper = mapCinetpayStatus(check.data.status);
  if (mapper === 'succeeded') {
    return {
      payment: {
        id: check.data.operator_id ? String(check.data.operator_id) : reference,
        amount: check.data.amount !== undefined
          ? providerNumber(Number(check.data.amount))
          : null,
        currency: providerCurrency(String(check.data.currency ?? '').toUpperCase()),
      },
      latestStatus: 'succeeded',
    };
  }

  return { payment: null, latestStatus: mapper };
}

async function lookupPawapayPayment(checkoutId: string | null): Promise<ProviderPaymentLookup> {
  if (!checkoutId) return { payment: null, latestStatus: 'pending' };

  const client = new PawapayClient(await resolvePawapayConfig());
  const lookup = await client.getCheckoutStatus(checkoutId);

  if (lookup.status !== 'FOUND') {
    return { payment: null, latestStatus: 'pending' };
  }

  const checkout = lookup.data;
  const mapped = mapPawapayStatus(checkout.status);

  if (checkout.status === 'COMPLETED') {
    // Comme dans `webhooks.ts` : chercher le dépôt COMPLETED dans l'historique
    // (le dernier `checkout.deposit` peut être une tentative FAILED).
    const deposit =
      checkout.depositsHistory?.find((entry) => entry.status === 'COMPLETED') ??
      (checkout.deposit?.status === 'COMPLETED' ? checkout.deposit : undefined);

    if (!deposit?.depositId) {
      // Pas de depositId exploitable : ne pas fabriquer un faux identifiant
      // (sinon remboursement impossible). La réconciliation repassera.
      return { payment: null, latestStatus: 'succeeded' };
    }

    return {
      payment: {
        id: deposit.depositId,
        amount: deposit.amount
          ? providerNumber(Number(deposit.amount))
          : providerNumber(Number(checkout.amounts?.[0]?.amount)),
        currency: deposit.currency ?? checkout.amounts?.[0]?.currency ?? null,
      },
      latestStatus: 'succeeded',
    };
  }

  return { payment: null, latestStatus: mapped };
}
