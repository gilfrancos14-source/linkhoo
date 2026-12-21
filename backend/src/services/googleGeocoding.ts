import { getGoogleMapsApiKey } from '../config/distanceProvider';

export interface GeocodeHit {
  label: string;
  lat: number;
  lng: number;
}

interface GoogleGeocodeResponse {
  status?: string;
  results?: Array<{
    formatted_address?: string;
    geometry?: { location?: { lat?: number; lng?: number } };
  }>;
}

function buildUrl(params: Record<string, string>, key: string): string {
  const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set('key', key);
  return url.toString();
}

function toHit(item: any): GeocodeHit | null {
  const lat = Number(item?.geometry?.location?.lat);
  const lng = Number(item?.geometry?.location?.lng);
  const label = String(item?.formatted_address || '').trim();
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !label) return null;
  return { label, lat, lng };
}

/** Géocodage d'adresse texte via Google Geocoding API. Retourne null si indisponible. */
export async function googleGeocodeAddress(
  query: string,
  opts?: { countryCode?: string | null; timeoutMs?: number },
): Promise<GeocodeHit | null> {
  const key = await getGoogleMapsApiKey();
  if (!key) return null;
  const q = query.trim();
  if (q.length < 3) return null;
  const params: Record<string, string> = { address: q, language: 'fr' };
  if (opts?.countryCode && /^[a-z]{2}$/i.test(opts.countryCode)) {
    params.components = `country:${opts.countryCode.toLowerCase()}`;
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), opts?.timeoutMs ?? 4000);
  try {
    const res = await fetch(buildUrl(params, key), {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as GoogleGeocodeResponse;
    if (data.status && !['OK', 'ZERO_RESULTS'].includes(data.status)) return null;
    for (const item of data.results || []) {
      const hit = toHit(item);
      if (hit) return hit;
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/** Géocodage inverse (coordonnées → adresse) via Google. */
export async function googleReverseGeocode(lat: number, lng: number, timeoutMs = 4000): Promise<string | null> {
  const key = await getGoogleMapsApiKey();
  if (!key) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(
      buildUrl({ latlng: `${lat},${lng}`, language: 'fr' }, key),
      { headers: { Accept: 'application/json' }, signal: controller.signal },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as GoogleGeocodeResponse;
    if (data.status !== 'OK') return null;
    return String(data.results?.[0]?.formatted_address || '').trim() || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}
