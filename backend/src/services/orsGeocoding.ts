import { getResolvedOpenRouteServiceConfig } from '../config/distanceProvider';

export interface OrsGeocodeHit {
  label: string;
  lat: number;
  lng: number;
}

type PeliasResponse = {
  features?: Array<{
    geometry?: { coordinates?: [number, number] };
    properties?: { label?: string; name?: string };
  }>;
  error?: unknown;
};

function peliasBaseUrl(): string {
  const env = (process.env.ORS_PELIAS_BASE_URL || '').trim().replace(/\/+$/, '');
  return env || 'https://api.heigit.org/pelias/v1';
}

async function orsGet(path: string, params: Record<string, string>, timeoutMs: number): Promise<PeliasResponse | null> {
  const cfg = await getResolvedOpenRouteServiceConfig().catch(() => null);
  const key = String(cfg?.apiKey || '').trim();
  if (!cfg?.enabled || !key || cfg.mode === 'off') return null;

  const url = new URL(`${peliasBaseUrl()}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Math.min(Math.max(timeoutMs, 1000), 15000));
  try {
    const res = await fetch(url.toString(), {
      headers: { accept: 'application/json', Authorization: key },
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => null)) as PeliasResponse | null;
    if (!res.ok) return null;
    return data;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function orsGeocodeAddress(
  query: string,
  opts?: { countryCode?: string | null; timeoutMs?: number; limit?: number },
): Promise<OrsGeocodeHit | null> {
  const q = String(query || '').trim();
  if (q.length < 3) return null;
  const params: Record<string, string> = { text: q, size: String(Math.min(Math.max(opts?.limit ?? 1, 1), 10)) };
  const cc = String(opts?.countryCode || '').trim().toLowerCase();
  if (/^[a-z]{2}$/.test(cc)) params['boundary.country'] = cc.toUpperCase();

  const data = await orsGet('/search', params, opts?.timeoutMs ?? 4000);
  for (const f of data?.features || []) {
    const lng = Number(f?.geometry?.coordinates?.[0]);
    const lat = Number(f?.geometry?.coordinates?.[1]);
    const label = String(f?.properties?.label || f?.properties?.name || '').trim();
    if (Number.isFinite(lat) && Number.isFinite(lng) && label) return { label, lat, lng };
  }
  return null;
}

export async function orsGeocodeSearch(
  query: string,
  opts?: { countryCode?: string | null; timeoutMs?: number; limit?: number },
): Promise<OrsGeocodeHit[]> {
  const q = String(query || '').trim();
  if (q.length < 3) return [];
  const limit = Math.min(Math.max(opts?.limit ?? 5, 1), 10);
  const params: Record<string, string> = { text: q, size: String(limit) };
  const cc = String(opts?.countryCode || '').trim().toLowerCase();
  if (/^[a-z]{2}$/.test(cc)) params['boundary.country'] = cc.toUpperCase();

  const data = await orsGet('/search', params, opts?.timeoutMs ?? 4000);
  const out: OrsGeocodeHit[] = [];
  for (const f of data?.features || []) {
    const lng = Number(f?.geometry?.coordinates?.[0]);
    const lat = Number(f?.geometry?.coordinates?.[1]);
    const label = String(f?.properties?.label || f?.properties?.name || '').trim();
    if (Number.isFinite(lat) && Number.isFinite(lng) && label) out.push({ label, lat, lng });
  }
  return out.slice(0, limit);
}

export async function orsReverseGeocode(lat: number, lng: number, timeoutMs = 4000): Promise<string | null> {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const data = await orsGet('/reverse', { 'point.lat': String(lat), 'point.lon': String(lng), size: '1' }, timeoutMs);
  const f = data?.features?.[0];
  const label = String(f?.properties?.label || f?.properties?.name || '').trim();
  return label || null;
}
