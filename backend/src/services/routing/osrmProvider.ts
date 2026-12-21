export interface LatLng {
  lat: number;
  lng: number;
}

export interface RouteStep {
  instruction: string;
  distanceMeters: number;
  durationSeconds: number;
  location: LatLng;
  maneuver?: string;
}

export type RoutingProviderName = 'osrm' | 'google';

export interface RouteResult {
  provider: RoutingProviderName;
  distanceMeters: number;
  durationSeconds: number;
  polyline: string;
  steps: RouteStep[];
  raw?: unknown;
}

export interface RoutingProvider {
  name: RoutingProviderName;
  route(origin: LatLng, destination: LatLng): Promise<RouteResult>;
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function resolveOsrmBaseUrl(market?: string | null): string {
  const m = (market || '').trim().toUpperCase();
  const byMarket = m ? (process.env[`OSRM_BASE_URL_${m}`] || process.env[`OSRM_URL_${m}`]) : undefined;
  const base = (byMarket || process.env.OSRM_BASE_URL || process.env.OSRM_URL || 'http://127.0.0.1:5000').trim();
  return base.replace(/\/+$/, '');
}

export class OsrmRoutingProvider implements RoutingProvider {
  public readonly name = 'osrm' as const;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(opts?: { baseUrl?: string; timeoutMs?: number; market?: string | null }) {
    this.baseUrl = (opts?.baseUrl || resolveOsrmBaseUrl(opts?.market)).replace(/\/+$/, '');
    const envTimeout = Number(process.env.ROUTING_TIMEOUT_MS);
    this.timeoutMs = opts?.timeoutMs ?? (Number.isFinite(envTimeout) && envTimeout > 0 ? envTimeout : 2000);
  }

  async route(origin: LatLng, destination: LatLng): Promise<RouteResult> {
    const coords = `${origin.lng},${origin.lat};${destination.lng},${destination.lat}`;
    const url = `${this.baseUrl}/route/v1/driving/${coords}?overview=full&geometries=polyline&steps=true&alternatives=false`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await fetch(url, { signal: controller.signal, headers: { 'accept': 'application/json' } });
      if (!res.ok) {
        throw new Error(`OSRM HTTP ${res.status}`);
      }
      const data: any = await res.json();
      if (data?.code !== 'Ok' || !Array.isArray(data?.routes) || !data.routes[0]) {
        throw new Error(`OSRM no route: ${data?.code ?? 'unknown'}`);
      }
      const route = data.routes[0];
      const distanceMeters = Math.max(0, Math.round(asNumber(route.distance) ?? 0));
      const durationSeconds = Math.max(0, Math.round(asNumber(route.duration) ?? 0));
      const polyline = typeof route.geometry === 'string' ? route.geometry : '';
      if (!polyline) throw new Error('OSRM missing geometry');

      const steps: RouteStep[] = [];
      const legs = Array.isArray(route.legs) ? route.legs : [];
      for (const leg of legs) {
        const legSteps = Array.isArray(leg?.steps) ? leg.steps : [];
        for (const step of legSteps) {
          const loc = step?.maneuver?.location;
          const lng = Array.isArray(loc) ? asNumber(loc[0]) : null;
          const lat = Array.isArray(loc) ? asNumber(loc[1]) : null;
          steps.push({
            instruction: String(step?.maneuver?.instruction || step?.name || 'Continuer'),
            distanceMeters: Math.max(0, Math.round(asNumber(step?.distance) ?? 0)),
            durationSeconds: Math.max(0, Math.round(asNumber(step?.duration) ?? 0)),
            location: { lat: lat ?? origin.lat, lng: lng ?? origin.lng },
            maneuver: typeof step?.maneuver?.type === 'string' ? step.maneuver.type : undefined,
          });
        }
      }

      return {
        provider: 'osrm',
        distanceMeters,
        durationSeconds,
        polyline,
        steps,
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}

export function getRoutingProvider(market?: string | null): RoutingProvider {
  // Open-source OSRM. Market-aware URL selection with fallback to default OSRM_BASE_URL.
  return new OsrmRoutingProvider({ market });
}
