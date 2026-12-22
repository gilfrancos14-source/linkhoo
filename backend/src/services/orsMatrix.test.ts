import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../config/distanceProvider', () => ({
  getResolvedOpenRouteServiceConfig: vi.fn(),
}));

import { getResolvedOpenRouteServiceConfig } from '../config/distanceProvider';
import { orsMatrix } from './orsMatrix';
import { getRoutingMetrics, resetRoutingMetricsForTests } from './routing/metrics';

const cfgMock = vi.mocked(getResolvedOpenRouteServiceConfig);

function mockFetchOnce(body: unknown, ok = true, status = 200) {
  const fn = vi.fn(async () => ({ ok, status, json: async () => body })) as unknown as typeof fetch;
  vi.stubGlobal('fetch', fn);
  return fn;
}

describe('orsMatrix', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    resetRoutingMetricsForTests();
    cfgMock.mockResolvedValue({
      enabled: true,
      apiKey: 'test-key',
      timeoutMs: 2000,
      baseUrl: 'https://api.heigit.org/openrouteservice',
      mode: 'primary_africa',
    } as any);
  });

  it('returns durations/distances and records an ORS success metric', async () => {
    const fetchMock = mockFetchOnce({
      durations: [[120, null]],
      distances: [[1500, null]],
    });
    const res = await orsMatrix(
      [{ lat: 6.3703, lng: 2.3912 }, { lat: 6.3654, lng: 2.4183 }],
      { sources: [1], destinations: [0], market: 'BJ' },
    );
    expect(res).toEqual({ durationsSeconds: [[120, null]], distancesMeters: [[1500, null]] });

    const calledUrl = String((fetchMock as any).mock.calls[0][0]);
    expect(calledUrl).toBe('https://api.heigit.org/openrouteservice/v2/matrix/driving-car');
    const body = JSON.parse((fetchMock as any).mock.calls[0][1].body);
    expect(body.sources).toEqual([1]);
    expect(body.destinations).toEqual([0]);
    expect(body.locations).toEqual([[2.3912, 6.3703], [2.4183, 6.3654]]);

    const m = getRoutingMetrics();
    expect(m.providers.ors.success).toBe(1);
    expect(m.providers.ors.total).toBe(1);
  });

  it('returns null and records a quota failure on HTTP 429', async () => {
    mockFetchOnce({ error: '429 Too Many Requests' }, false, 429);
    const res = await orsMatrix([{ lat: 0, lng: 0 }, { lat: 1, lng: 1 }], { market: 'BJ' });
    expect(res).toBeNull();
    const m = getRoutingMetrics();
    expect(m.providers.ors.failure).toBe(1);
    expect(m.providers.ors.quotaErrors).toBe(1);
  });

  it('returns null when ORS is disabled without calling fetch', async () => {
    cfgMock.mockResolvedValue({
      enabled: false,
      apiKey: 'test-key',
      timeoutMs: 2000,
      baseUrl: 'https://api.heigit.org/openrouteservice',
      mode: 'off',
    } as any);
    const fetchMock = vi.fn() as unknown as typeof fetch;
    vi.stubGlobal('fetch', fetchMock);
    const res = await orsMatrix([{ lat: 0, lng: 0 }, { lat: 1, lng: 1 }]);
    expect(res).toBeNull();
    expect((fetchMock as any)).not.toHaveBeenCalled();
    expect(getRoutingMetrics().providers.ors.total).toBe(0);
  });
});
