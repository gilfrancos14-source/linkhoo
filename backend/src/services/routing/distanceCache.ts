import { createClient } from 'redis';
import type { LatLng } from './types';

/** Cache Redis des distances Routes (économise le quota Google). */
export interface CachedRoute {
  distanceMeters: number;
  durationSeconds: number;
  source: 'google' | 'osrm' | 'ors' | 'mixed' | 'fallback' | 'unavailable';
  cachedAt: string;
}

const PREFIX = 'taxi:distance:v1:';
type RedisClient = ReturnType<typeof createClient>;
let client: RedisClient | null = null;
let connectPromise: Promise<void> | null = null;
let errorLogged = false;

const ttlSeconds = () => {
  const raw = Number(process.env.DISTANCE_CACHE_TTL_SECONDS);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 86400;
};

export const distanceCacheKey = (origin: LatLng, destination: LatLng) =>
  `${origin.lat.toFixed(5)},${origin.lng.toFixed(5)}>${destination.lat.toFixed(5)},${destination.lng.toFixed(5)}`;

async function ready(): Promise<RedisClient | null> {
  const url = process.env.REDIS_URL?.trim();
  if (!url) return null;
  if (!client) {
    client = createClient({ url });
    client.on('error', (err: unknown) => {
      if (errorLogged) return;
      errorLogged = true;
      console.warn(`[distance-cache] Redis inaccessible (${err instanceof Error ? err.message : String(err)}) : cache ignoré.`);
    });
  }
  try {
    if (!client.isOpen) {
      connectPromise ??= client.connect().then(() => undefined).catch((err) => { connectPromise = null; throw err; });
      await connectPromise;
    }
    return client;
  } catch {
    return null;
  }
}

export async function getCachedRoute(origin: LatLng, destination: LatLng): Promise<CachedRoute | null> {
  try {
    const c = await ready();
    const raw = c ? await c.get(PREFIX + distanceCacheKey(origin, destination)) : null;
    if (!raw) return null;
    const p = JSON.parse(raw) as CachedRoute;
    if (![p?.distanceMeters, p?.durationSeconds].every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0)) return null;
    return p;
  } catch {
    return null;
  }
}

export async function setCachedRoute(
  origin: LatLng,
  destination: LatLng,
  route: { distanceMeters: number; durationSeconds: number; source: CachedRoute['source'] },
): Promise<void> {
  try {
    const c = await ready();
    if (!c) return;
    await c.set(PREFIX + distanceCacheKey(origin, destination), JSON.stringify({ ...route, cachedAt: new Date().toISOString() }), { EX: ttlSeconds() });
  } catch {
    // best-effort
  }
}
