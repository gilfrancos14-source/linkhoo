import type { MarketCode } from '../config/markets';
import { isMarketSupported as pawapaySupported } from './pawapay/config';
import { isMarketSupported as cinetpaySupported } from './cinetpay/config';

export type PaymentProviderName = 'pawapay' | 'cinetpay';
export type PaymentsProvider = PaymentProviderName;
export const PAYMENTS_PROVIDERS: readonly PaymentsProvider[] = ['pawapay', 'cinetpay'];

/**
 * Routage fournisseur par marché — source de vérité unique.
 *
 * Règles :
 * - un marché supporté par CinetPay passe par CinetPay (CinetPay reste
 *   prioritaire sur les marchés communs CI, BJ, SN, CM, BF) ;
 * - un marché que CinetPay ne supporte pas passe par pawaPay s'il le supporte
 *   (CG, GA) ;
 * - un marché supporté par aucun des deux (NE) est refusé en amont par
 *   `isOnlinePaymentSupported`.
 *
 * La disponibilité des clés n'influence JAMAIS ce choix : si le provider
 * désigné pour le marché n'est pas configuré, l'appel échoue explicitement
 * (jamais de bascule silencieuse vers l'autre rail).
 */
export function resolvePaymentProvider(market: MarketCode): PaymentProviderName {
  const cinet = cinetpaySupported(market);
  const pawa = pawapaySupported(market);

  if (cinet) return 'cinetpay';
  if (pawa) return 'pawapay';
  // Aucun provider ne couvre ce marché : l'appelant doit avoir vérifié
  // `isOnlinePaymentSupported(market)` avant de demander un provider.
  return 'pawapay';
}

export function isPawapayProvider(market: MarketCode): boolean {
  return resolvePaymentProvider(market) === 'pawapay';
}

export function isCinetpayProvider(market: MarketCode): boolean {
  return resolvePaymentProvider(market) === 'cinetpay';
}

export function isOnlinePaymentSupported(market: MarketCode): boolean {
  return pawapaySupported(market) || cinetpaySupported(market);
}
