/**
 * Géocodage pour localiser une adresse lorsque les coordonnées ne sont pas
 * fournies. Google Geocoding est prioritaire (même clé que Routes, configurée
 * dans l'admin) ; Photon/Nominatim restent un repli de disponibilité.
 */

import { googleGeocodeAddress } from './googleGeocoding';
import { orsGeocodeAddress } from './orsGeocoding';
import { getResolvedOpenRouteServiceConfig } from '../config/distanceProvider';

export interface GeocodeCandidate {
  label: string;
  lat: number;
  lng: number;
}

const DEFAULT_TIMEOUT_MS = 3000;

function finiteCoord(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

async function queryPhoton(query: string, timeoutMs: number): Promise<GeocodeCandidate | null> {
  try {
    const url = new URL('https://photon.komoot.io/api/');
    url.searchParams.set('q', query);
    url.searchParams.set('limit', '1');
    url.searchParams.set('lang', 'fr');
    const res = await fetch(url.toString(), {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      features?: Array<{
        geometry?: { coordinates?: [number, number] };
        properties?: { name?: string; city?: string; country?: string };
      }>;
    };
    const feature = data.features?.[0];
    const lng = finiteCoord(feature?.geometry?.coordinates?.[0]);
    const lat = finiteCoord(feature?.geometry?.coordinates?.[1]);
    if (lat === null || lng === null) return null;
    const label = [feature?.properties?.name, feature?.properties?.city, feature?.properties?.country]
      .filter(Boolean)
      .join(', ');
    return { label: label || query, lat, lng };
  } catch {
    return null;
  }
}

async function queryNominatim(
  query: string,
  countryCode: string | null,
  timeoutMs: number,
): Promise<GeocodeCandidate | null> {
  try {
    const url = new URL('https://nominatim.openstreetmap.org/search');
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('q', query);
    url.searchParams.set('limit', '1');
    if (countryCode) url.searchParams.set('countrycodes', countryCode);
    const res = await fetch(url.toString(), {
      headers: { Accept: 'application/json', 'User-Agent': 'Ilehya/1.0 (taxi-booking pricing)' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Array<{ display_name?: string; lat?: string; lon?: string }>;
    const item = Array.isArray(data) ? data[0] : null;
    const lat = finiteCoord(item?.lat);
    const lng = finiteCoord(item?.lon);
    if (lat === null || lng === null) return null;
    return { label: item?.display_name || query, lat, lng };
  } catch {
    return null;
  }
}

/**
 * Géocode une adresse texte. Retourne null si aucun fournisseur ne répond
 * ou si l'adresse n'est pas reconnue.
 */
const AFRICAN_MARKETS = new Set(['CI','BJ','SN','TG','CM','BF','CG','GA','GN','ML','NE','CD']);

export async function geocodeAddress(
  query: string,
  opts?: { market?: string | null; timeoutMs?: number },
): Promise<GeocodeCandidate | null> {
  const q = (query || '').trim();
  if (q.length < 3) return null;
  const timeoutMs =
    opts?.timeoutMs && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
      ? opts.timeoutMs
      : DEFAULT_TIMEOUT_MS;
  const countryCode = opts?.market ? opts.market.trim().toLowerCase() : null;
  const orsCfg = await getResolvedOpenRouteServiceConfig().catch(() => null);
  const isAfrican = AFRICAN_MARKETS.has(String(opts?.market || '').trim().toUpperCase());
  const orsPrimary = !!orsCfg?.enabled && orsCfg.mode === 'primary_africa' && isAfrican;
  const orsFallback = !!orsCfg?.enabled && orsCfg.mode !== 'off' && !orsPrimary;

  if (orsPrimary) {
    const ors = await orsGeocodeAddress(q, { countryCode, timeoutMs });
    if (ors) return ors;
  }

  const google = await googleGeocodeAddress(q, { countryCode, timeoutMs });
  if (google) return google;

  if (orsFallback) {
    const ors = await orsGeocodeAddress(q, { countryCode, timeoutMs });
    if (ors) return ors;
  }

  const photon = await queryPhoton(q, timeoutMs);
  if (photon) return photon;
  return queryNominatim(q, countryCode && countryCode.length === 2 ? countryCode : null, timeoutMs);
}
