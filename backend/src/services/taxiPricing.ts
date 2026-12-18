import { getRoutingProvider, type LatLng, type RoutingProvider } from './routing/osrmProvider';
import { getTaxiPricePerKm } from './taxiSettings';

/**
 * Tarification des courses taxi.
 *
 * Le prix est calculé côté serveur à partir de deux distances routières :
 *  - approche : position actuelle du chauffeur → point de prise en charge du client ;
 *  - trajet   : point de prise en charge → destination (appartement réservé).
 *
 * Les distances proviennent d'OSRM lorsque disponible. En cas d'échec OSRM
 * (service coupé, timeout, aucune route), on retombe sur une estimation à vol
 * d'oiseau majorée d'un coefficient routier, afin de ne jamais bloquer la
 * réservation avec un prix aléatoire.
 *
 * Tarif unique : prix au kilomètre appliqué à la distance totale (approche +
 * trajet). Aucun frais de base ni tarif minimum.
 *
 * Configurable par variables d'environnement (surcharge par marché) :
 *  - TAXI_PRICE_PER_KM[_<MARKET>]     (défaut : 500 XOF / km)
 *  - TAXI_FALLBACK_ROAD_FACTOR[_<MARKET>] (défaut : 1.3)
 *  - TAXI_FALLBACK_SPEED_KMH[_<MARKET>]   (défaut : 25)
 */

export const TAXI_CURRENCY = 'XOF' as const;

export interface RouteLegEstimate {
  distanceMeters: number;
  durationSeconds: number;
  source: 'osrm' | 'fallback' | 'unavailable';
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
  pricingSource: 'osrm' | 'fallback' | 'mixed';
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

/**
 * Config tarifaire asynchrone : priorité env (override), puis paramètre DB marché, puis défaut.
 */
export async function getTaxiFareConfigAsync(market?: string | null): Promise<TaxiFareConfig> {
  const envPrice = readMarketEnvNumber('PRICE_PER_KM', market);
  const dbPrice = envPrice == null ? await getTaxiPricePerKm(market).catch(() => null) : null;
  return {
    pricePerKm: envPrice ?? dbPrice ?? DEFAULT_CONFIG.pricePerKm,
    fallbackRoadFactor: readMarketEnvNumber('FALLBACK_ROAD_FACTOR', market) ?? DEFAULT_CONFIG.fallbackRoadFactor,
    fallbackSpeedKmh: readMarketEnvNumber('FALLBACK_SPEED_KMH', market) ?? DEFAULT_CONFIG.fallbackSpeedKmh,
  };
}

/**
 * Ancienneté maximale acceptée pour la position du chauffeur au moment où il
 * accepte la course. Une position plus vieille est ignorée (approche non
 * facturée) plutôt que de faire payer au client un trajet fantôme.
 */
export function getDriverLocationMaxAgeMs(): number {
  const raw = process.env.TAXI_DRIVER_LOCATION_MAX_AGE_MS;
  const value = raw === undefined || raw === '' ? Number.NaN : Number(raw);
  return Number.isFinite(value) && value > 0 ? value : 15 * 60 * 1000;
}

/**
 * Délai maximal d'attente d'une position fraîche quand le chauffeur accepte
 * une course avec une position trop ancienne : on la lui redemande en direct
 * (WebSocket `location_request`) avant de figer le prix. `0` désactive la
 * relance (on facture alors sans approche).
 */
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

export function haversineMeters(a: LatLng, b: LatLng): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h)));
}

function fallbackLeg(origin: LatLng, destination: LatLng, config: TaxiFareConfig): RouteLegEstimate {
  const straight = haversineMeters(origin, destination);
  const distanceMeters = Math.max(0, Math.round(straight * config.fallbackRoadFactor));
  const speedMps = Math.max(1, (config.fallbackSpeedKmh * 1000) / 3600);
  const durationSeconds = distanceMeters > 0 ? Math.max(1, Math.round(distanceMeters / speedMps)) : 0;
  return { distanceMeters, durationSeconds, source: 'fallback' };
}

/**
 * Estime une liaison (distance + durée) via OSRM, avec repli sûr.
 */
export async function estimateRouteLeg(
  origin: LatLng,
  destination: LatLng,
  market?: string | null,
  provider?: Pick<RoutingProvider, 'route'>,
): Promise<RouteLegEstimate> {
  const config = await getTaxiFareConfigAsync(market);
  const routing = provider ?? getRoutingProvider(market);
  try {
    const route = await routing.route(origin, destination);
    return {
      distanceMeters: Math.max(0, Math.round(route.distanceMeters)),
      durationSeconds: Math.max(0, Math.round(route.durationSeconds)),
      source: 'osrm',
    };
  } catch {
    return fallbackLeg(origin, destination, config);
  }
}

/**
 * Calcule le devis taxi à partir des deux liaisons estimées.
 * Formule : prix = arrondi(prixAuKm × (approche + trajet) / 1000).
 */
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

  const hasFallback = params.approach.source === 'fallback' || params.trip.source === 'fallback';
  const hasOsrm = params.approach.source === 'osrm' || params.trip.source === 'osrm';
  const pricingSource: TaxiFareQuote['pricingSource'] = hasFallback
    ? hasOsrm
      ? 'mixed'
      : 'fallback'
    : 'osrm';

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

/**
 * Devis complet : position chauffeur → client (approche) puis client → destination (trajet).
 */
export async function calculateTaxiFare(params: {
  driverLocation: LatLng | null;
  pickup: LatLng;
  destination: LatLng;
  market?: string | null;
  provider?: Pick<RoutingProvider, 'route'>;
}): Promise<TaxiFareQuote> {
  const { driverLocation, pickup, destination, market, provider } = params;
  const routing = provider ?? getRoutingProvider(market);

  const trip = await estimateRouteLeg(pickup, destination, market, routing);
  const approach: RouteLegEstimate = driverLocation
    ? await estimateRouteLeg(driverLocation, pickup, market, routing)
    : { distanceMeters: 0, durationSeconds: 0, source: 'unavailable' };

  const config = await getTaxiFareConfigAsync(market);
  return computeTaxiFare({ approach, trip, market, config });
}

/**
 * Extrait des coordonnées depuis le JSON `drivers.last_location` (formats latitude/longitude ou lat/lng).
 */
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
