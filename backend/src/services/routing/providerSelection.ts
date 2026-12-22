import type { RoutingProvider } from './types';
import { GoogleMapsRoutingProvider } from './googleMapsProvider';
import { OpenRouteServiceProvider } from './openRouteServiceProvider';
import {
  getResolvedGoogleMapsDistanceConfig,
  getResolvedOpenRouteServiceConfig,
} from '../../config/distanceProvider';

const AFRICAN_MARKETS = new Set(['CI', 'BJ', 'SN', 'TG', 'CM', 'BF', 'CG', 'GA', 'GN', 'ML', 'NE', 'CD']);

export function isAfricanMarket(market?: string | null): boolean {
  return AFRICAN_MARKETS.has(String(market || '').trim().toUpperCase());
}

/**
 * Providers de routing configurés, dans l'ordre d'usage pour le marché :
 *  - `primary_africa` + marché africain : ORS d'abord, Google en fallback ;
 *  - `fallback` : Google d'abord, ORS en fallback ;
 *  - `off` / défaut : Google d'abord (ORS si activé et mode non off).
 */
export async function getConfiguredRoutingProviders(market?: string | null): Promise<RoutingProvider[]> {
  const [google, ors] = await Promise.all([
    getResolvedGoogleMapsDistanceConfig().catch(() => ({ enabled: false, apiKey: '', timeoutMs: 8000, browserApiKey: '', mobileApiKey: '', iosApiKey: '' })),
    getResolvedOpenRouteServiceConfig().catch(() => ({ enabled: false, apiKey: '', timeoutMs: 8000, baseUrl: 'https://api.heigit.org/openrouteservice', mode: 'off' as const })),
  ]);
  const googleProvider = google.enabled && google.apiKey ? new GoogleMapsRoutingProvider({ apiKey: google.apiKey, timeoutMs: google.timeoutMs }) : null;
  const orsProvider = ors.enabled && ors.apiKey && ors.mode !== 'off'
    ? new OpenRouteServiceProvider({ apiKey: ors.apiKey, timeoutMs: ors.timeoutMs, baseUrl: ors.baseUrl }) : null;
  if (ors.mode === 'fallback') return [googleProvider, orsProvider].filter(Boolean) as RoutingProvider[];
  if (orsProvider && ors.mode === 'primary_africa' && isAfricanMarket(market)) {
    return [orsProvider, googleProvider].filter(Boolean) as RoutingProvider[];
  }
  return [googleProvider, orsProvider].filter(Boolean) as RoutingProvider[];
}
