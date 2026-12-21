import type { LatLng, RouteResult, RoutingProvider } from './osrmProvider';

function parseDurationSeconds(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, Math.round(value));
  if (typeof value !== 'string') return 0;
  const m = value.trim().match(/^([0-9]+(?:\.[0-9]+)?)s$/);
  if (!m) return 0;
  const n = Number(m[1]);
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
}

export class GoogleMapsRoutingProvider implements RoutingProvider {
  public readonly name = 'google' as const;
  private readonly apiKey: string;
  private readonly timeoutMs: number;

  constructor(opts: { apiKey: string; timeoutMs?: number }) {
    this.apiKey = opts.apiKey;
    this.timeoutMs = opts.timeoutMs ?? 8000;
  }

  async route(origin: LatLng, destination: LatLng): Promise<RouteResult> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const body = {
        origin: { location: { latLng: { latitude: origin.lat, longitude: origin.lng } } },
        destination: { location: { latLng: { latitude: destination.lat, longitude: destination.lng } } },
        travelMode: 'DRIVE',
        routingPreference: 'TRAFFIC_UNAWARE',
        computeAlternativeRoutes: false,
        units: 'METRIC',
        languageCode: 'fr-FR',
      };

      const res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'content-type': 'application/json',
          'X-Goog-Api-Key': this.apiKey,
          // Request only what we need to limit cost/response size.
          'X-Goog-FieldMask': 'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline',
        },
        body: JSON.stringify(body),
      });

      const json: any = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = json?.error?.message || json?.error?.status || `HTTP ${res.status}`;
        throw new Error(`Google Routes API error: ${msg}`);
      }
      const route = json?.routes?.[0];
      const distanceMeters = Number(route?.distanceMeters);
      if (!Number.isFinite(distanceMeters) || distanceMeters < 0) {
        throw new Error('Google Routes API missing distanceMeters');
      }
      const durationSeconds = parseDurationSeconds(route?.duration);
      const polyline = typeof route?.polyline?.encodedPolyline === 'string' ? route.polyline.encodedPolyline : '';
      return {
        provider: 'google',
        distanceMeters: Math.max(0, Math.round(distanceMeters)),
        durationSeconds,
        polyline,
        steps: [],
        raw: undefined,
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}
