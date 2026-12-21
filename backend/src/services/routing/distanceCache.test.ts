import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  client: {
    isOpen: true,
    on: vi.fn(),
    connect: vi.fn(),
    get: vi.fn(),
    set: vi.fn(),
  },
}));

vi.mock('redis', () => ({ createClient: mocks.createClient }));

const A = { lat: 6.37027, lng: 2.39123 };
const B = { lat: 6.36543, lng: 2.41831 };

describe('distanceCache', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.client.isOpen = true;
    mocks.client.on.mockImplementation(() => undefined);
    mocks.client.connect.mockResolvedValue(undefined);
    mocks.client.get.mockReset();
    mocks.client.set.mockReset().mockResolvedValue('OK');
    mocks.createClient.mockReturnValue(mocks.client);
    vi.stubEnv('REDIS_URL', 'redis://test');
    vi.stubEnv('DISTANCE_CACHE_TTL_SECONDS', '3600');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('construit une clé stable et sensible au sens du trajet', async () => {
    const { distanceCacheKey } = await import('./distanceCache');
    expect(distanceCacheKey(A, B)).toBe(distanceCacheKey(A, B));
    expect(distanceCacheKey(A, B)).not.toBe(distanceCacheKey(B, A));
  });

  it('retourne une distance mise en cache', async () => {
    const { distanceCacheKey, getCachedRoute } = await import('./distanceCache');
    mocks.client.get.mockResolvedValue(
      JSON.stringify({
        distanceMeters: 5234,
        durationSeconds: 612,
        source: 'google',
        cachedAt: '2026-12-21T00:00:00.000Z',
      }),
    );

    const result = await getCachedRoute(A, B);

    expect(result).toMatchObject({ distanceMeters: 5234, durationSeconds: 612, source: 'google' });
    expect(mocks.client.get).toHaveBeenCalledWith(`taxi:distance:v1:${distanceCacheKey(A, B)}`);
  });

  it('rejette une entrée de cache corrompue (distance nulle ou invalide)', async () => {
    const { getCachedRoute } = await import('./distanceCache');
    mocks.client.get.mockResolvedValue(
      JSON.stringify({ distanceMeters: null, durationSeconds: 0, source: 'google', cachedAt: '2026-12-21T00:00:00.000Z' }),
    );

    await expect(getCachedRoute(A, B)).resolves.toBeNull();
  });

  it('écrit la distance avec un TTL', async () => {
    const { distanceCacheKey, setCachedRoute } = await import('./distanceCache');

    await setCachedRoute(A, B, { distanceMeters: 5234, durationSeconds: 612, source: 'google' });

    expect(mocks.client.set).toHaveBeenCalledWith(
      `taxi:distance:v1:${distanceCacheKey(A, B)}`,
      expect.any(String),
      { EX: 3600 },
    );
  });

  it('ignore silencieusement le cache si REDIS_URL est absente', async () => {
    vi.stubEnv('REDIS_URL', '');
    const { getCachedRoute } = await import('./distanceCache');

    await expect(getCachedRoute(A, B)).resolves.toBeNull();
    expect(mocks.createClient).not.toHaveBeenCalled();
  });
});
