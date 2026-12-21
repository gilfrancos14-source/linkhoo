import { getGoogleMapsApiKey } from '../config/distanceProvider';

export interface GeocodeHit { label: string; lat: number; lng: number; }

type GoogleGeocodeResponse = {
  status?: string;
  results?: Array<{ formatted_address?: string; geometry?: { location?: { lat?: number; lng?: number } } }>;
};

async function fetchGoogleGeocode(params: Record<string, string>, timeoutMs: number): Promise<GoogleGeocodeResponse | null> {
  const key = await getGoogleMapsApiKey();
  if (!key) return null;
  const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set('key', key);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url.toString(), { headers: { Accept: 'application/json' }, signal: controller.signal });
    return res.ok ? ((await res.json()) as GoogleGeocodeResponse) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/** Géocodage d'adresse texte via Google Geocoding API. */
export async function googleGeocodeAddress(
  query: string,
  opts?: { countryCode?: string | null; timeoutMs?: number },
): Promise<GeocodeHit | null> {
  const q = query.trim();
  if (q.length < 3) return null;
  const params: Record<string, string> = { address: q, language: 'fr' };
  if (opts?.countryCode && /^[a-z]{2}$/i.test(opts.countryCode)) params.components = `country:${opts.countryCode.toLowerCase()}`;
  const data = await fetchGoogleGeocode(params, opts?.timeoutMs ?? 4000);
  if (!data || (data.status && !['OK', 'ZERO_RESULTS'].includes(data.status))) return null;
  for (const item of data.results || []) {
    const lat = Number(item?.geometry?.location?.lat);
    const lng = Number(item?.geometry?.location?.lng);
    const label = String(item?.formatted_address || '').trim();
    if (Number.isFinite(lat) && Number.isFinite(lng) && label) return { label, lat, lng };
  }
  return null;
}

/** Géocodage inverse (coordonnées -> adresse) via Google. */
export async function googleReverseGeocode(lat: number, lng: number, timeoutMs = 4000): Promise<string | null> {
  const data = await fetchGoogleGeocode({ latlng: `${lat},${lng}`, language: 'fr' }, timeoutMs);
  return data?.status === 'OK' ? String(data.results?.[0]?.formatted_address || '').trim() || null : null;
}
