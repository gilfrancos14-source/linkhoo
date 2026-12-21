import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { googleGeocodeAddress, googleReverseGeocode } from './googleGeocoding';

const mocks = vi.hoisted(() => ({ getKey: vi.fn<() => Promise<string>>() }));

vi.mock('../config/distanceProvider', () => ({ getGoogleMapsApiKey: mocks.getKey }));

describe('googleGeocoding', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getKey.mockResolvedValue('test-key');
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('géocode une adresse avec la clé configurée et le filtre pays', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        status: 'OK',
        results: [
          { formatted_address: 'Cotonou, Bénin', geometry: { location: { lat: 6.3654, lng: 2.4183 } } },
        ],
      }),
    });
    globalThis.fetch = fetchMock as any;

    const hit = await googleGeocodeAddress('Cotonou', { countryCode: 'BJ' });

    expect(hit).toEqual({ label: 'Cotonou, Bénin', lat: 6.3654, lng: 2.4183 });
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain('maps.googleapis.com/maps/api/geocode/json');
    expect(url).toContain('key=test-key');
    expect(url).toContain('country%3Abj');
  });

  it('fait un géocodage inverse', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ status: 'OK', results: [{ formatted_address: 'Abidjan, Côte d’Ivoire' }] }),
    }) as any;

    await expect(googleReverseGeocode(5.35, -4.01)).resolves.toBe('Abidjan, Côte d’Ivoire');
  });

  it('retourne null sans clé API', async () => {
    mocks.getKey.mockResolvedValue('');
    globalThis.fetch = vi.fn() as any;

    await expect(googleGeocodeAddress('Cotonou')).resolves.toBeNull();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('retourne null sur erreur API', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ status: 'REQUEST_DENIED' }),
    }) as any;

    await expect(googleGeocodeAddress('Cotonou')).resolves.toBeNull();
  });
});
