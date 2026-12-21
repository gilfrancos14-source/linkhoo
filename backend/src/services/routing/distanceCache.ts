import { createClient } from 'redis';
import type { LatLng } from './types';

/**
 * Cache des distances Google Routes dans Redis.
 *
 * Objectif : éviter de consommer le quota mensuel gratuit pour des trajets
 * identiques déjà calculés. Clé = coordonnées arrondies (ordre conservé, le
 * sens du trajet compte). En cas d'indisponibilité Redis, le cache est
 * ignoré : on retombe sur l'appel Google (aucune erreur pour l'utilisateur).
 */

export interface CachedRoute {
  distanceMeters: number;
  durationSeconds: number;
  source: 'google' | 'osrm' | 'fallback' | 'unavailable';
  cachedAt: string;
}

const PREFIX = 'taxi:distance:v1:';

function buildClient(url: string) {
  return createClient({ url });
}

type RedisClient = ReturnType<typeof buildClient>;

let client: RedisClient | null = null;
let connectPromise: Promise<void> | null = null;
let errorLogged = false;

function getTtlSeconds(): number {
  const raw = Number(process.env.DISTANCE_CACHE_TTL_SECONDS);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 24 * 60 * 60;
}

function round(value: number): string {
  return value.toFixed(5);
}

export function distanceCacheKey(origin: LatLng, destination: LatLng): string {
  return `${round(origin.lat)},${round(origin.lng)}>${round(destination.lat)},${round(destination.lng)}`;
}

function getClient(): RedisClient | null {
  const url = process.env.REDIS_URL?.trim();
  if (!url) return null;
  if (!client) {
    const c = buildClient(url);
    c.on('error', (err: unknown) => {
      if (errorLogged) return;
      errorLogged = true;
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[distance-cache] Redis inaccessible (${msg}) : cache ignoré.`);
    });
    client = c;
  }
  return client;
}

async function ready(): Promise<RedisClient | null> {
  const c = getClient();
  if (!c) return null;
  try {
    if (!c.isOpen) {
      // Une seule connexion concurrente : évite le double connect() sous charge.
      if (!connectPromise) {
        connectPromise = c.connect()
          .then(() => undefined)
          .catch((err: unknown) => {
            connectPromise = null; // permet une tentative ultérieure
            throw err;
          });
      }
      await connectPromise;
    }
    return c;
  } catch {
    return null;
  }
}

export async function getCachedRoute(origin: LatLng, destination: LatLng): Promise<CachedRoute | null> {
  const c = await ready();
  if (!c) return null;
  try {
    const raw = await c.get(PREFIX + distanceCacheKey(origin, destination));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedRoute;
    // Rejette explicitement toute valeur corrompue (null/NaN → prix nul).
    if (
      typeof parsed?.distanceMeters !== 'number' ||
      !Number.isFinite(parsed.distanceMeters) ||
      parsed.distanceMeters < 0 ||
      typeof parsed?.durationSeconds !== 'number' ||
      !Number.isFinite(parsed.durationSeconds) ||
      parsed.durationSeconds < 0
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function setCachedRoute(
  origin: LatLng,
  destination: LatLng,
  route: { distanceMeters: number; durationSeconds: number; source: CachedRoute['source'] },
): Promise<void> {
  const c = await ready();
  if (!c) return;
  try {
    const value: CachedRoute = { ...route, cachedAt: new Date().toISOString() };
    await c.set(PREFIX + distanceCacheKey(origin, destination), JSON.stringify(value), { EX: getTtlSeconds() });
  } catch {
    // Cache best-effort : ne jamais faire échouer un calcul de prix.
  }
}
