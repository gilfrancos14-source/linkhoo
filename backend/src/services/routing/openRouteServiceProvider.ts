import type { LatLng, RouteResult, RoutingProvider } from './types';

export class OpenRouteServiceProvider implements RoutingProvider {
  public readonly name = 'ors' as const;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly baseUrl: string;

  constructor(opts: { apiKey: string; timeoutMs?: number; baseUrl?: string }) {
    this.apiKey = opts.apiKey;
    this.timeoutMs = opts.timeoutMs ?? 8000;
    const raw = (opts.baseUrl || 'https://api.heigit.org/openrouteservice').replace(/\/+$/, '');
    this.baseUrl = (raw === 'https://api.openrouteservice.org' || raw === 'https://api.openrouteservice.org/ors')
      ? 'https://api.heigit.org/openrouteservice'
      : (raw === 'https://api.heigit.org' ? 'https://api.heigit.org/openrouteservice' : raw);
  }

  async route(origin: LatLng, destination: LatLng): Promise<RouteResult> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await fetch(`${this.baseUrl}/v2/directions/driving-car`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          Authorization: this.apiKey,
        },
        body: JSON.stringify({
          coordinates: [[origin.lng, origin.lat], [destination.lng, destination.lat]],
          instructions: false,
        }),
      });
      const json: any = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = json?.error?.message || json?.error || `HTTP ${res.status}`;
        throw new Error(`OpenRouteService error: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`);
      }
      const summary = json?.routes?.[0]?.summary;
      const distanceMeters = Number(summary?.distance);
      const durationSeconds = Number(summary?.duration);
      if (!Number.isFinite(distanceMeters) || distanceMeters < 0) throw new Error('OpenRouteService missing distance');
      return {
        provider: 'ors',
        distanceMeters: Math.max(0, Math.round(distanceMeters)),
        durationSeconds: Number.isFinite(durationSeconds) && durationSeconds >= 0 ? Math.round(durationSeconds) : 0,
        polyline: typeof json?.routes?.[0]?.geometry === 'string' ? json.routes[0].geometry : '',
        steps: [],
        raw: undefined,
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}
