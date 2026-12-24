import type { LatLng, RoutingProvider } from './routing/types';
import { getCachedRoute, setCachedRoute } from './routing/distanceCache';
import { getConfiguredRoutingProviders } from './routing/providerSelection';
import { isQuotaOrRateLimitError, recordRoutingMetric } from './routing/metrics';
import { getTaxiPricePerKm } from './taxiSettings';

/**
 * Tarification des courses taxi.
 *
 * Distance réelle routière (km) calculée côté serveur :
 *  - approche : position actuelle du chauffeur → point de prise en charge client ;
 *  - trajet   : point de prise en charge → destination.
 *
 * Provider de distance (configurable admin / env) :
 *  - Google Maps Routes API uniquement (si activé + clé configurée)
 *
 * Aucune estimation locale : si Google est désactivé ou indisponible, le calcul
 * échoue explicitement (DISTANCE_PROVIDER_UNAVAILABLE) au lieu de produire un
 * prix arbitraire.
 */

export const TAXI_CURRENCY = 'XOF' as const;

export class DistanceUnavailableError extends Error {
  readonly status = 503;
  readonly code = 'DISTANCE_PROVIDER_UNAVAILABLE' as const;

  constructor(message: string) {
    super(message);
    this.name = 'DistanceUnavailableError';
  }
}

export interface RouteLegEstimate {
  distanceMeters: number;
  durationSeconds: number;
  source: 'google' | 'osrm' | 'ors' | 'mixed' | 'fallback' | 'unavailable';
}

export interface TaxiFareConfig {
  pricePerKm: number;
}

export interface TaxiFareQuote {
  currency: typeof TAXI_CURRENCY;
  price: number;
  estimatedDurationMinutes: number;
  pricePerKm: number;
  distanceFare: number;
  approachDistanceMeters: number;
  tripDistanceMeters: number;
  totalDistanceMeters: number;
  approachDurationSeconds: number;
  tripDurationSeconds: number;
  totalDurationSeconds: number;
  pricingSource: 'google' | 'osrm' | 'ors' | 'fallback' | 'mixed';
  approachSource: RouteLegEstimate['source'];
  tripSource: RouteLegEstimate['source'];
}

const DEFAULT_CONFIG: TaxiFareConfig = {
  pricePerKm: 500,
};

function readMarketEnvNumber(suffix: string, market?: string | null): number | null {
  const candidates: string[] = [];
  const m = (market || '').trim().toUpperCase();
  if (m) candidates.push(`TAXI_${suffix}_${m}`);
  candidates.push(`TAXI_${suffix}`);
  for (const key of candidates) {
    const raw = process.env[key];
    if (raw === undefined || raw === null || raw === '') continue;
    const value = Number(raw);
    if (Number.isFinite(value) && value >= 0) return value;
  }
  return null;
}

export function getTaxiFareConfig(market?: string | null): TaxiFareConfig {
  return {
    pricePerKm: readMarketEnvNumber('PRICE_PER_KM', market) ?? DEFAULT_CONFIG.pricePerKm,
  };
}

export async function getTaxiFareConfigAsync(market?: string | null): Promise<TaxiFareConfig> {
  const envPrice = readMarketEnvNumber('PRICE_PER_KM', market);
  const dbPrice = envPrice == null ? await getTaxiPricePerKm(market).catch(() => null) : null;
  return {
    pricePerKm: envPrice ?? dbPrice ?? DEFAULT_CONFIG.pricePerKm,
  };
}

export function getDriverLocationMaxAgeMs(): number {
  const raw = process.env.TAXI_DRIVER_LOCATION_MAX_AGE_MS;
  const value = raw === undefined || raw === '' ? Number.NaN : Number(raw);
  return Number.isFinite(value) && value > 0 ? value : 15 * 60 * 1000;
}

export function getDriverLocationRefetchTimeoutMs(): number {
  const raw = process.env.TAXI_DRIVER_LOCATION_REFETCH_TIMEOUT_MS;
  const value = raw === undefined || raw === '' ? Number.NaN : Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : 5_000;
}

export function isValidLatLng(point: unknown): point is LatLng {
  if (!point || typeof point !== 'object') return false;
  const { lat, lng } = point as Partial<LatLng>;
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export async function estimateRouteLeg(
  origin: LatLng,
  destination: LatLng,
  market?: string | null,
  provider?: Pick<RoutingProvider, 'route' | 'name'>,
): Promise<RouteLegEstimate> {
  const providers: Array<Pick<RoutingProvider, 'route' | 'name'>> = provider ? [provider] : await getConfiguredRoutingProviders(market);
  if (providers.length === 0) {
    throw new DistanceUnavailableError("Service de distance indisponible : aucun fournisseur (Google Maps / OpenRouteService) n'est activé ou configuré.");
  }

  const cached = provider ? null : await getCachedRoute(origin, destination);
  if (cached) {
    return {
      distanceMeters: Math.max(0, Math.round(Number(cached.distanceMeters))),
      durationSeconds: Math.max(0, Math.round(Number(cached.durationSeconds))),
      source: cached.source,
    };
  }

  let lastErr: any;
  let firstFailedProvider: 'google' | 'ors' | null = null;
  for (const p of providers) {
    const started = Date.now();
    try {
      const route = await p.route(origin, destination);
      const source: RouteLegEstimate['source'] = p.name === 'google' ? 'google' : p.name === 'ors' ? 'ors' : 'osrm';
      const leg: RouteLegEstimate = { distanceMeters: Math.max(0, Math.round(route.distanceMeters)), durationSeconds: Math.max(0, Math.round(route.durationSeconds)), source };
      if ((source === 'google' || source === 'ors')) {
        recordRoutingMetric({ provider: source, market, ok: true, durationMs: Date.now() - started, fallbackFrom: firstFailedProvider ?? undefined });
      }
      if (!provider) void setCachedRoute(origin, destination, leg);
      return leg;
    } catch (error: any) {
      lastErr = error;
      const source = p.name === 'google' ? 'google' : p.name === 'ors' ? 'ors' : null;
      if (source) {
        const quotaHit = isQuotaOrRateLimitError(error);
        recordRoutingMetric({ provider: source, market, ok: false, durationMs: Date.now() - started, error: error?.message || String(error), quotaHit });
        if (quotaHit) {
          console.warn('[routing][quota]', { provider: source, market, message: error?.message || String(error) });
        } else {
          console.warn('[routing][failure]', { provider: source, market, message: error?.message || String(error) });
        }
        if (!firstFailedProvider) firstFailedProvider = source;
      }
    }
  }
  throw new DistanceUnavailableError(`Impossible de calculer la distance routière : ${lastErr?.message || 'fournisseur indisponible'}`);
}

const KNOWN_MISSION_PRICING_SOURCES = new Set(['google', 'ors', 'osrm', 'mixed']);

/**
 * Reconstitue la source d'une jambe à partir du `pricing_source` d'une mission
 * (missions historiques non re-estimées) : on conserve la valeur réelle — une
 * course tarifiée par Google reste `google` — et seul un inconnu/vide retombe
 * sur `fallback`.
 */
export function missionPricingSourceToLegSource(
  raw: unknown,
): 'google' | 'ors' | 'osrm' | 'mixed' | 'fallback' {
  const value = String(raw ?? '').trim().toLowerCase();
  return (KNOWN_MISSION_PRICING_SOURCES.has(value) ? value : 'fallback') as
    | 'google'
    | 'ors'
    | 'osrm'
    | 'mixed'
    | 'fallback';
}

export function computeTaxiFare(params: {
  approach: RouteLegEstimate;
  trip: RouteLegEstimate;
  market?: string | null;
  config?: TaxiFareConfig;
}): TaxiFareQuote {
  const config = params.config ?? getTaxiFareConfig(params.market);
  const approachDistanceMeters = Math.max(0, Math.round(params.approach.distanceMeters));
  const tripDistanceMeters = Math.max(0, Math.round(params.trip.distanceMeters));
  const approachDurationSeconds = Math.max(0, Math.round(params.approach.durationSeconds));
  const tripDurationSeconds = Math.max(0, Math.round(params.trip.durationSeconds));

  const totalDistanceMeters = approachDistanceMeters + tripDistanceMeters;
  const distanceFare = Math.round((totalDistanceMeters / 1000) * config.pricePerKm);
  const price = distanceFare;

  const totalDurationSeconds = approachDurationSeconds + tripDurationSeconds;
  const estimatedDurationMinutes = totalDurationSeconds > 0 ? Math.max(1, Math.ceil(totalDurationSeconds / 60)) : 0;

  const sources = [params.approach.source, params.trip.source].filter((s) => s !== 'unavailable');
  const unique = Array.from(new Set(sources));
  const pricingSource: TaxiFareQuote['pricingSource'] =
    unique.length === 0 ? 'fallback'
    : unique.length === 1 ? (unique[0] as TaxiFareQuote['pricingSource'])
    : 'mixed';

  return {
    currency: TAXI_CURRENCY,
    price,
    estimatedDurationMinutes,
    pricePerKm: config.pricePerKm,
    distanceFare,
    approachDistanceMeters,
    tripDistanceMeters,
    totalDistanceMeters,
    approachDurationSeconds,
    tripDurationSeconds,
    totalDurationSeconds,
    pricingSource,
    approachSource: params.approach.source,
    tripSource: params.trip.source,
  };
}

export async function calculateTaxiFare(params: {
  driverLocation: LatLng | null;
  pickup: LatLng;
  destination: LatLng;
  market?: string | null;
  provider?: Pick<RoutingProvider, 'route' | 'name'>;
}): Promise<TaxiFareQuote> {
  const { driverLocation, pickup, destination, market, provider } = params;

  const trip = await estimateRouteLeg(pickup, destination, market, provider);
  const approach: RouteLegEstimate = driverLocation
    ? await estimateRouteLeg(driverLocation, pickup, market, provider)
    : { distanceMeters: 0, durationSeconds: 0, source: 'unavailable' };

  const config = await getTaxiFareConfigAsync(market);
  return computeTaxiFare({ approach, trip, market, config });
}

export function parseDriverLocation(raw: unknown): LatLng | null {
  if (!raw) return null;
  let value: any = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== 'object') return null;
  const lat = Number(value.latitude ?? value.lat);
  const lng = Number(value.longitude ?? value.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const point = { lat, lng };
  return isValidLatLng(point) ? point : null;
}
