/**
 * Géolocalisation « pays » à partir de l'IP du visiteur.
 *
 * - deux services gratuits en secours (ipwho.is puis ipapi.co) : si le
 *   premier est indisponible ou rate-limité, on essaie le second plutôt que
 *   de renvoyer « pays inconnu » et de retomber sur CI ;
 * - l'IP n'est jamais stockée en clair : seule son empreinte SHA-256 sert de
 *   clé de cache (24 h), conformément à la règle « pas de PII dans le cache » ;
 * - les IP privées/loopback (développement, tests, proxys internes) sont
 *   ignorées : on ne peut pas en déduire un pays ;
 * - toute panne du service est silencieuse : la section landing concernée
 *   disparaît simplement, le reste du site continue normalement.
 */

import { createHash } from 'crypto';
import { isIP } from 'net';
import type { Request } from 'express';
import { SecureCache } from '../utils/SecureCache';
import { MARKETS, type MarketCode } from '../config/markets';
import { logger } from '../lib/logger';
import { lookupLocal } from '../utils/geoVerification';

const GEO_TIMEOUT_MS = 4_000;
const CACHE_TTL_SECONDS = 24 * 60 * 60;

const geoCache = new SecureCache();

/** Correspondance ISO 3166-1 alpha-2 → marché Linkehoo. */
const COUNTRY_TO_MARKET: Readonly<Record<string, MarketCode>> = {
  CI: 'CI', BJ: 'BJ', SN: 'SN', TG: 'TG', CM: 'CM', BF: 'BF',
  CG: 'CG', GA: 'GA', GN: 'GN', ML: 'ML', NE: 'NE', CD: 'CD',
};

function isPrivate(ip: string): boolean {
  if (ip.startsWith('127.') || ip === '::1' || ip === '0.0.0.0') return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.')) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return true;
  if (ip.startsWith('169.254.') || ip.toLowerCase().startsWith('fe80:')) return true;
  if (ip.toLowerCase().startsWith('fc') || ip.toLowerCase().startsWith('fd')) return true;
  return false;
}

function headerValue(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

/**
 * IP du visiteur, cherchée dans les en-têtes posés par nos proxys puis dans
 * `req.ip` (Express, `TRUST_PROXY=1` en prod).
 *
 * Plusieurs sources sont nécessaires : derrière nginx + CDN, `req.ip` peut
 * être l'IP du CDN (dans un pays hors marché) alors que `CF-Connecting-IP` ou
 * `X-Real-IP` portent l'IP réelle du téléphone. Les IP privées/loopback sont
 * ignorées : on ne peut pas en déduire un pays.
 */
export function clientIp(req: Request): string | null {
  const headers = req.headers ?? {};
  const forwarded = headerValue(headers['x-forwarded-for']);
  const candidates = [
    // Quand un CDN est devant nginx, $remote_addr (donc X-Real-IP) est l'IP
    // du CDN : CF-Connecting-IP est la seule à porter l'IP du téléphone.
    headerValue(headers['cf-connecting-ip']),
    // Sinon, nginx l'a posé avec $remote_addr (l'en-tête entrant est écrasé).
    headerValue(headers['x-real-ip']),
    forwarded ? forwarded.split(',')[0]?.trim() : null,
    req.ip || req.socket.remoteAddress || '',
  ];

  for (const raw of candidates) {
    // Express peut renvoyer une adresse IPv4 mappée IPv6 : ::ffff:1.2.3.4.
    const ip = (raw ?? '').replace(/^::ffff:/i, '').trim();
    if (ip && isIP(ip) !== 0 && !isPrivate(ip)) return ip;
  }
  return null;
}

function cacheKey(ip: string): string {
  return `geo:${createHash('sha256').update(ip).digest('hex')}`;
}

type GeoBody = Record<string, unknown>;

interface GeoProvider {
  readonly name: string;
  readonly url: (ip: string) => string;
  readonly parse: (body: GeoBody) => GeoInfo | null;
}

export interface GeoInfo {
  readonly countryCode: string | null;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly country?: string | null;
  readonly city?: string | null;
  readonly timezone?: string | null;
  readonly suspicious?: boolean;
  readonly status?: 'ok' | 'review' | 'unknown';
}

const EMPTY_GEO: GeoInfo = {
  countryCode: null,
  latitude: null,
  longitude: null,
  status: 'unknown',
};

function coordinate(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function geoInfo(countryCode: unknown, latitude: unknown, longitude: unknown): GeoInfo | null {
  if (typeof countryCode !== 'string' || !countryCode.trim()) return null;
  return {
    countryCode: countryCode.trim().toUpperCase(),
    latitude: coordinate(latitude),
    longitude: coordinate(longitude),
  };
}

/**
 * Deux services gratuits : si le premier est en panne, rate-limité ou renvoie
 * un pays inconnu, on essaie le second. Sans ce secours, une panne du service
 * unique faisait retomber TOUS les visiteurs sur le marché CI.
 */
const GEO_PROVIDERS: readonly GeoProvider[] = [
  {
    name: 'ipwho.is',
    url: (ip) => `https://ipwho.is/${encodeURIComponent(ip)}`,
    parse: (body) =>
      body.success === true
        ? geoInfo(body.country_code, body.latitude, body.longitude)
        : null,
  },
  {
    name: 'ipapi.co',
    url: (ip) => `https://ipapi.co/${encodeURIComponent(ip)}/json/`,
    parse: (body) => geoInfo(body.country_code, body.latitude, body.longitude),
  },
];

async function lookupWith(provider: GeoProvider, ip: string): Promise<GeoInfo | null> {
  try {
    const res = await fetch(provider.url(ip), {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(GEO_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return provider.parse((await res.json()) as GeoBody);
  } catch (error) {
    logger.warn('[geoip] fournisseur indisponible (non bloquant)', {
      provider: provider.name,
      error: error instanceof Error ? error.message : error,
    });
    return null;
  }
}

/** Pays + coordonnées de l'IP, mis en cache sous l'IP hachée. */
export async function lookupGeo(ip: string): Promise<GeoInfo> {
  const key = cacheKey(ip);
  const cached = geoCache.get<GeoInfo>(key);
  if (cached !== undefined) return cached;

  // Source primaire : base MMDB locale (CC0, openipdata.org) — aucun appel
  // réseau et aucun quota. Les API publiques ne servent plus que de repli.
  const local = await lookupLocal(ip);
  let info: GeoInfo =
    local.countryCode !== null
      ? {
          countryCode: local.countryCode,
          latitude: local.latitude,
          longitude: local.longitude,
          country: local.country,
          city: local.city,
          timezone: local.timezone,
          suspicious: local.suspicious,
          status: local.suspicious ? 'review' : 'ok',
        }
      : EMPTY_GEO;

  for (const provider of GEO_PROVIDERS) {
    if (info.countryCode) break;
    const result = await lookupWith(provider, ip);
    if (result) {
      info = result;
      break;
    }
  }

  // Un échec réseau ne doit pas masquer la section pendant 24 h : on retente
  // rapidement. Une réponse réussie (même « pays inconnu ») garde le TTL long.
  const failed = info === EMPTY_GEO;
  geoCache.set(key, info, failed ? 300 : CACHE_TTL_SECONDS);
  return info;
}

/** Retourne le code ISO du pays, ou null si introuvable/indisponible. */
export async function lookupCountry(ip: string): Promise<string | null> {
  return (await lookupGeo(ip)).countryCode;
}

/** Distance grande cercle (haversine) en km. */
function distanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

/**
 * Marchés voisins du visiteur, classés du plus proche au plus éloigné, en
 * excluant le sien (déjà présenté plus haut). En développement, l'IP est
 * locale : on part d'Abidjan et on exclut la Côte d'Ivoire.
 */
export async function nearestMarketsFromRequest(
  req: Request,
  count = 3,
): Promise<{ markets: MarketCode[]; ownMarket: MarketCode | null }> {
  const ip = clientIp(req);
  const geo = ip ? await lookupGeo(ip) : EMPTY_GEO;
  const ownMarket = geo.countryCode
    ? COUNTRY_TO_MARKET[geo.countryCode] ?? null
    : null;
  const env = process.env.NODE_ENV;
  const dev = !env || env === 'development';
  const devMarket: MarketCode | null = dev ? 'CI' : null;
  const origin = ownMarket ?? devMarket;
  if (!origin) return { markets: [], ownMarket };

  // Production : on n'invente aucune position. Sans coordonnées issues de
  // l'IP, il n'y a pas de « pays le plus proche » fiable → on masque la
  // section plutôt que de prendre le centre du pays par défaut.
  const center = MARKETS.find((item) => item.code === origin)?.center;
  const lat = geo.latitude ?? (dev ? center?.lat : undefined);
  const lng = geo.longitude ?? (dev ? center?.lng : undefined);
  if (lat === undefined || lng === undefined) return { markets: [], ownMarket };

  const exclude = ownMarket ?? devMarket;
  const sorted = MARKETS.filter((item) => item.code !== exclude)
    .map((item) => ({
      code: item.code,
      distance: distanceKm(lat, lng, item.center.lat, item.center.lng),
    }))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, count)
    .map((item) => item.code);

  return { markets: sorted, ownMarket };
}

/** Marché voisin le plus proche (1ᵉʳ de la liste classée). */
export async function nearestMarketFromRequest(req: Request): Promise<{
  market: MarketCode | null;
  ownMarket: MarketCode | null;
}> {
  const { markets, ownMarket } = await nearestMarketsFromRequest(req, 1);
  return { market: markets[0] ?? null, ownMarket };
}

/**
 * Repli développement : une IP locale (127.0.0.1) ne donne aucun pays. Pour
 * que la section landing soit visible immédiatement sur localhost, on prend
 * le marché CI. Jamais en production, ni dans les tests (NODE_ENV=test).
 */
function devFallback(): {
  market: MarketCode | null;
  countryCode: string | null;
  status: 'ok' | 'review' | 'unknown';
} {
  const env = process.env.NODE_ENV;
  if (!env || env === 'development') return { market: 'CI', countryCode: 'CI', status: 'unknown' };
  return { market: null, countryCode: null, status: 'unknown' };
}

/** Résout le marché Linkehoo correspondant au pays du visiteur. */
export async function marketFromRequest(req: Request): Promise<{
  market: MarketCode | null;
  countryCode: string | null;
  status: 'ok' | 'review' | 'unknown';
}> {
  const ip = clientIp(req);
  if (!ip) {
    // En production, une IP introuvable signifie presque toujours un proxy
    // mal déclaré (TRUST_PROXY / X-Real-IP) : on le trace sans logger l'IP.
    if (process.env.NODE_ENV === 'production') {
      logger.warn('[geoip] IP visiteur introuvable : vérifier TRUST_PROXY / X-Real-IP');
    }
    return devFallback();
  }

  const geo = await lookupGeo(ip);
  const countryCode = geo.countryCode;
  const market = countryCode ? COUNTRY_TO_MARKET[countryCode] ?? null : null;
  const status = geo.status ?? 'unknown';
  if (market) return { countryCode, market, status };

  // Trace utile en production : distingue « pays non résolu » (panne geoIP)
  // de « pays résolu mais hors marché » (mauvais IP de proxy par exemple).
  logger.warn('[geoip] marché indéterminé', { countryCode });
  // Pays connu mais hors marché : on garde le code pays (utile au debug), le
  // marché reste nul sauf en développement où l'on force l'aperçu CI.
  return { countryCode, market: devFallback().market, status };
}
