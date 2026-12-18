import type { MarketCode } from '../config/markets';
import { isMarketSupported as pawapaySupported } from './pawapay/config';
import { isMarketSupported as cinetpaySupported } from './cinetpay/config';

export type PaymentProviderName = 'pawapay' | 'cinetpay';
export type PaymentsProvider = PaymentProviderName;
export const PAYMENTS_PROVIDERS: readonly PaymentsProvider[] = ['pawapay', 'cinetpay'];

export function getPaymentsProvider(): PaymentsProvider {
  return 'pawapay';
}

/**
 * Routage fournisseur par marché.
 * - CG, GA : PawaPay (CinetPay ne les couvre pas)
 * - Marchés CinetPay : CinetPay par défaut
 * - Sinon PawaPay si supporté
 */
export function resolvePaymentProvider(market: MarketCode): PaymentProviderName {
  const cinet = cinetpaySupported(market);
  const pawa = pawapaySupported(market);
  if (market === 'CG' || market === 'GA') return pawa ? 'pawapay' : (cinet ? 'cinetpay' : 'pawapay');
  if (cinet) return 'cinetpay';
  if (pawa) return 'pawapay';
  return 'pawapay';
}

export function isPawapayProvider(market?: MarketCode): boolean {
  if (market) return resolvePaymentProvider(market) === 'pawapay';
  // compat historique: indique que le module PawaPay existe.
  return true;
}
export function isCinetpayProvider(market?: MarketCode): boolean {
  if (market) return resolvePaymentProvider(market) === 'cinetpay';
  return cinetpaySupported(('CI' as MarketCode));
}

export function isOnlinePaymentSupported(market: MarketCode): boolean {
  return pawapaySupported(market) || cinetpaySupported(market);
}
