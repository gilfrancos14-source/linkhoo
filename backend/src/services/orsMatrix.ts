import { getResolvedOpenRouteServiceConfig } from '../config/distanceProvider';
import { isQuotaOrRateLimitError, recordRoutingMetric } from './routing/metrics';

type LatLng = { lat: number; lng: number };

export interface OrsMatrixResult {
  durationsSeconds: Array<Array<number | null>>;
  distancesMeters: Array<Array<number | null>>;
}

function orsBaseUrl(raw: string): string {
  const u = String(raw || '').trim().replace(/\/+$/, '');
  if (!u) return 'https://api.heigit.org/openrouteservice';
  if (u === 'https://api.openrouteservice.org' || u === 'https://api.openrouteservice.org/ors') return 'https://api.heigit.org/openrouteservice';
  if (u === 'https://api.heigit.org') return 'https://api.heigit.org/openrouteservice';
  return u;
}

function normalizeRows(rows: unknown): Array<Array<number | null>> {
  if (!Array.isArray(rows)) return [];
  return rows.map((row) =>
    Array.isArray(row)
      ? row.map((v) => (v === null || v === undefined ? null : (Number.isFinite(Number(v)) ? Number(v) : null)))
      : [],
  );
}

/** Matrix ORS (durées/distances). Retourne null si ORS non configuré/indisponible. */
export async function orsMatrix(
  locations: LatLng[],
  opts?: { sources?: number[]; destinations?: number[]; profile?: 'driving-car'; timeoutMs?: number; market?: string | null },
): Promise<OrsMatrixResult | null> {
  const cfg = await getResolvedOpenRouteServiceConfig().catch(() => null);
  const key = String(cfg?.apiKey || '').trim();
  if (!cfg?.enabled || !key || cfg.mode === 'off') return null;
  if (!Array.isArray(locations) || locations.length < 2) return null;

  const controller = new AbortController();
  const timeoutMs = Math.min(Math.max(opts?.timeoutMs ?? cfg.timeoutMs ?? 8000, 1000), 15000);
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();
  try {
    const base = orsBaseUrl(cfg.baseUrl);
    const profile = opts?.profile || 'driving-car';
    const res = await fetch(`${base}/v2/matrix/${profile}`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'content-type': 'application/json', accept: 'application/json', Authorization: key },
      body: JSON.stringify({
        locations: locations.map((p) => [p.lng, p.lat]),
        sources: opts?.sources,
        destinations: opts?.destinations,
        metrics: ['duration', 'distance'],
        resolve_locations: false,
      }),
    });
    const json: any = await res.json().catch(() => null);
    if (!res.ok) {
      const message = json?.error?.message || json?.error || `HTTP ${res.status}`;
      const err = new Error(typeof message === 'string' ? message : JSON.stringify(message));
      recordRoutingMetric({
        provider: 'ors',
        market: opts?.market ?? null,
        ok: false,
        durationMs: Date.now() - started,
        error: err.message,
        quotaHit: isQuotaOrRateLimitError(err),
      });
      return null;
    }
    const durations = normalizeRows(json?.durations);
    const distances = normalizeRows(json?.distances);
    if (durations.length === 0 || distances.length === 0) {
      recordRoutingMetric({
        provider: 'ors',
        market: opts?.market ?? null,
        ok: false,
        durationMs: Date.now() - started,
        error: 'matrix_response_invalid',
      });
      return null;
    }
    recordRoutingMetric({
      provider: 'ors',
      market: opts?.market ?? null,
      ok: true,
      durationMs: Date.now() - started,
    });
    return { durationsSeconds: durations, distancesMeters: distances };
  } catch (error: any) {
    recordRoutingMetric({
      provider: 'ors',
      market: opts?.market ?? null,
      ok: false,
      durationMs: Date.now() - started,
      error: error?.message || String(error),
      quotaHit: isQuotaOrRateLimitError(error),
    });
    return null;
  } finally {
    clearTimeout(timeout);
  }
}
