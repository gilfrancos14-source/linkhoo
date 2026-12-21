import type { LatLng, RoutingProvider } from './routing/types';
import { GoogleMapsRoutingProvider } from './routing/googleMapsProvider';
import { getCachedRoute, setCachedRoute } from './routing/distanceCache';
import { getResolvedGoogleMapsDistanceConfig } from '../config/distanceProvider';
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
  source: 'google' | 'osrm' | 'fallback' | 'unavailable';
}

export interface TaxiFareConfig {
  pricePerKm: number;
  fallbackRoadFactor: number;
  fallbackSpeedKmh: number;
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
  pricingSource: 'google' | 'osrm' | 'fallback' | 'mixed';
  approachSource: RouteLegEstimate['source'];
  tripSource: RouteLegEstimate['source'];
}

const DEFAULT_CONFIG: TaxiFareConfig = {
  pricePerKm: 500,
  fallbackRoadFactor: 1.3,
  fallbackSpeedKmh: 25,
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
    fallbackRoadFactor: readMarketEnvNumber('FALLBACK_ROAD_FACTOR', market) ?? DEFAULT_CONFIG.fallbackRoadFactor,
    fallbackSpeedKmh: readMarketEnvNumber('FALLBACK_SPEED_KMH', market) ?? DEFAULT_CONFIG.fallbackSpeedKmh,
  };
}

export async function getTaxiFareConfigAsync(market?: string | null): Promise<TaxiFareConfig> {
  const envPrice = readMarketEnvNumber('PRICE_PER_KM', market);
  const dbPrice = envPrice == null ? await getTaxiPricePerKm(market).catch(() => null) : null;
  return {
    pricePerKm: envPrice ?? dbPrice ?? DEFAULT_CONFIG.pricePerKm,
    fallbackRoadFactor: readMarketEnvNumber('FALLBACK_ROAD_FACTOR', market) ?? DEFAULT_CONFIG.fallbackRoadFactor,
    fallbackSpeedKmh: readMarketEnvNumber('FALLBACK_SPEED_KMH', market) ?? DEFAULT_CONFIG.fallbackSpeedKmh,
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

async function getConfiguredRoutingProviders(): Promise<RoutingProvider[]> {
  const cfg = await getResolvedGoogleMapsDistanceConfig().catch(() => ({
    enabled: false,
    apiKey: '',
    timeoutMs: 8000,
  }));
  if (!cfg.enabled || !cfg.apiKey) return [];
  return [new GoogleMapsRoutingProvider({ apiKey: cfg.apiKey, timeoutMs: cfg.timeoutMs })];
}

export async function estimateRouteLeg(
  origin: LatLng,
  destination: LatLng,
  market?: string | null,
  provider?: Pick<RoutingProvider, 'route' | 'name'>,
): Promise<RouteLegEstimate> {
  const providers: Array<Pick<RoutingProvider, 'route' | 'name'>> = provider ? [provider] : await getConfiguredRoutingProviders();

  if (providers.length === 0) {
    throw new DistanceUnavailableError(
      'Service de distance indisponible : Google Maps n’est pas activé ou aucune clé API n’est configurée.',
    );
  }

  // Trajet déjà calculé : évite de consommer le quota Google à nouveau.
  // Un provider injecté explicitement (tests / override) contourne le cache partagé.
  const cached = provider ? null : await getCachedRoute(origin, destination);
  if (cached) {
    return {
      distanceMeters: Math.max(0, Math.round(Number(cached.distanceMeters))),
      durationSeconds: Math.max(0, Math.round(Number(cached.durationSeconds))),
      source: cached.source,
    };
  }

  const p = providers[0];
  try {
    const route = await p.route(origin, destination);
    const source: RouteLegEstimate['source'] = p.name === 'google' ? 'google' : 'osrm';
    const leg: RouteLegEstimate = {
      distanceMeters: Math.max(0, Math.round(route.distanceMeters)),
      durationSeconds: Math.max(0, Math.round(route.durationSeconds)),
      source,
    };
    if (!provider) void setCachedRoute(origin, destination, leg);
    return leg;
  } catch (error: any) {
    throw new DistanceUnavailableError(
      `Impossible de calculer la distance routière : ${error?.message || 'fournisseur indisponible'}`,
    );
  }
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
