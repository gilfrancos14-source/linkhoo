import { afterEach, describe, expect, it, vi } from 'vitest';
import { GoogleMapsRoutingProvider } from './googleMapsProvider';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GoogleMapsRoutingProvider', () => {
  it('retourne la distance et la durée routières depuis Google Routes API', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        routes: [
          {
            distanceMeters: 5234,
            duration: '912s',
            polyline: { encodedPolyline: 'abc' },
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const provider = new GoogleMapsRoutingProvider({ apiKey: 'test-key', timeoutMs: 2000 });
    const result = await provider.route({ lat: 6.36, lng: 2.41 }, { lat: 6.37, lng: 2.42 });

    expect(result.provider).toBe('google');
    expect(result.distanceMeters).toBe(5234);
    expect(result.durationSeconds).toBe(912);
    expect(result.polyline).toBe('abc');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('routes.googleapis.com/directions/v2:computeRoutes');
    expect((init as any).headers['X-Goog-Api-Key']).toBe('test-key');
  });

  it('lève une erreur si Google renvoie une erreur HTTP', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 403,
      json: async () => ({ error: { status: 'PERMISSION_DENIED', message: 'API key invalid' } }),
    }));

    const provider = new GoogleMapsRoutingProvider({ apiKey: 'bad-key' });
    await expect(provider.route({ lat: 6.36, lng: 2.41 }, { lat: 6.37, lng: 2.42 }))
      .rejects.toThrow(/Google Routes API error/);
  });
});
