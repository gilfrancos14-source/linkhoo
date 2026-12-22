import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../config/distanceProvider', () => ({
  getResolvedOpenRouteServiceConfig: vi.fn(async () => ({
    enabled: true,
    apiKey: 'test-key',
    timeoutMs: 2000,
    baseUrl: 'https://api.heigit.org/openrouteservice',
    mode: 'primary_africa',
  })),
}));

import { orsGeocodeAddress, orsGeocodeSearch, orsReverseGeocode } from './orsGeocoding';

function mockFetchOnce(body: unknown, ok = true, status = 200) {
  const fn = vi.fn(async () => ({
    ok,
    status,
    json: async () => body,
  })) as unknown as typeof fetch;
  vi.stubGlobal('fetch', fn);
  return fn;
}

describe('orsGeocoding', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it('parses a forward geocode result', async () => {
    const fetchMock = mockFetchOnce({
      features: [
        { geometry: { coordinates: [2.3912, 6.3703] }, properties: { label: 'Cotonou, Benin' } },
      ],
    });
    const hit = await orsGeocodeAddress('Cotonou', { countryCode: 'bj' });
    expect(hit).toEqual({ label: 'Cotonou, Benin', lat: 6.3703, lng: 2.3912 });
    const calledUrl = String((fetchMock as any).mock.calls[0][0]);
    expect(calledUrl).toContain('https://api.heigit.org/pelias/v1/search');
    expect(calledUrl).toContain('boundary.country=BJ');
  });

  it('returns multiple search results and caps at limit', async () => {
    mockFetchOnce({
      features: [
        { geometry: { coordinates: [2.4, 6.3] }, properties: { label: 'A' } },
        { geometry: { coordinates: [2.5, 6.4] }, properties: { label: 'B' } },
      ],
    });
    const results = await orsGeocodeSearch('Cotonou', { limit: 5 });
    expect(results).toHaveLength(2);
    expect(results[0]).toEqual({ label: 'A', lat: 6.3, lng: 2.4 });
  });

  it('parses reverse geocode label', async () => {
    mockFetchOnce({
      features: [{ properties: { label: 'PLANETCOM Sarl Benin, Cotonou' } }],
    });
    const label = await orsReverseGeocode(6.3703, 2.3912);
    expect(label).toBe('PLANETCOM Sarl Benin, Cotonou');
  });

  it('returns null on HTTP error', async () => {
    mockFetchOnce({ error: 'boom' }, false, 500);
    expect(await orsGeocodeAddress('Cotonou')).toBeNull();
    expect(await orsReverseGeocode(6.37, 2.39)).toBeNull();
  });
});
