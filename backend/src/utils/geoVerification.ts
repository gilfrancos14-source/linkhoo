/**
 * Vérification multi-signaux du pays déclaré.
 *
 * Source : base MMDB CC0 d'openipdata.org (pays, ville, fuseau, et traits
 * VPN/proxy/hébergement), lue en local — aucun appel réseau, aucune clé.
 *
 * L'IP seule ne prouve pas la présence physique : le résultat est donc un
 * statut (`ok` / `review` / `blocked`) avec des raisons, jamais une vérité.
 */
import { createHash } from 'crypto';
import path from 'path';
import { Reader } from '@maxmind/geoip2-node';
import { SecureCache } from './SecureCache';

const DB_PATH = process.env.GEOIP_DB_PATH ?? path.resolve(process.cwd(), 'data/geoip.mmdb');
const cache = new SecureCache();
const CACHE_TTL = 24 * 60 * 60;

type GeoReader = Awaited<ReturnType<typeof Reader.open>>;
let readerPromise: Promise<GeoReader | null> | null = null;

async function getReader(): Promise<GeoReader | null> {
  if (!readerPromise) {
    readerPromise = Reader.open(DB_PATH).catch(() => null);
  }
  return readerPromise;
}

export interface LocalGeo {
  countryCode: string | null;
  country: string | null;
  city: string | null;
  latitude: number | null;
  longitude: number | null;
  timezone: string | null;
  /** Connexion anonymisée / hébergement : signal faible, jamais une preuve. */
  suspicious: boolean;
  reasons: string[];
}

function empty(): LocalGeo {
  return {
    countryCode: null,
    country: null,
    city: null,
    latitude: null,
    longitude: null,
    timezone: null,
    suspicious: false,
    reasons: [],
  };
}

/** Lookup local, mis en cache sous IP hachée (jamais l'IP en clair). */
export async function lookupLocal(ip: string | null | undefined): Promise<LocalGeo> {
  if (!ip || process.env.GEOIP_DISABLE_LOCAL === '1') return empty();
  const key = `local-geo:${createHash('sha256').update(ip).digest('hex')}`;
  const cached = cache.get<LocalGeo>(key);
  if (cached !== undefined) return cached;

  let result = empty();
  const reader = await getReader();
  if (reader) {
    try {
      const row = reader.city(ip);
      const traits = row.traits ?? {};
      const reasons: string[] = [];
      if (traits.isHostingProvider) reasons.push('hebergement');
      if (traits.isAnonymousVpn) reasons.push('vpn');
      if (traits.isTorExitNode) reasons.push('tor');
      if (traits.isPublicProxy || traits.isResidentialProxy || traits.isAnonymousProxy) {
        reasons.push('proxy');
      }
      result = {
        countryCode: row.country?.isoCode?.toUpperCase() ?? null,
        country: row.country?.names?.en ?? null,
        city: row.city?.names?.en ?? null,
        latitude: row.location?.latitude ?? null,
        longitude: row.location?.longitude ?? null,
        timezone: row.location?.timeZone ?? null,
        suspicious: reasons.length > 0,
        reasons,
      };
    } catch {
      // IP invalide ou absente de la base : on garde le résultat vide.
    }
  }
  cache.set(key, result, CACHE_TTL);
  return result;
}

/** Fuseaux acceptés par marché (Africa/* + UTC générique). */
const MARKET_TIMEZONES: Readonly<Record<string, readonly string[]>> = {
  CI: ['Africa/Abidjan', 'Africa/Conakry', 'Africa/Bamako', 'Etc/GMT', 'UTC'],
  BJ: ['Africa/Porto-Novo', 'Africa/Lagos', 'Etc/GMT', 'UTC'],
  SN: ['Africa/Dakar', 'Etc/GMT', 'UTC'],
  TG: ['Africa/Lome', 'Etc/GMT', 'UTC'],
  CM: ['Africa/Douala', 'Africa/Lagos', 'Africa/Kinshasa'],
  BF: ['Africa/Ouagadougou', 'Etc/GMT', 'UTC'],
  CG: ['Africa/Brazzaville', 'Africa/Kinshasa', 'Africa/Lagos'],
  GA: ['Africa/Libreville', 'Africa/Lagos', 'Africa/Kinshasa'],
  GN: ['Africa/Conakry', 'Africa/Abidjan', 'Etc/GMT', 'UTC'],
  ML: ['Africa/Bamako', 'Africa/Abidjan', 'Etc/GMT', 'UTC'],
  NE: ['Africa/Niamey', 'Africa/Lagos', 'Etc/GMT', 'UTC'],
  CD: ['Africa/Kinshasa', 'Africa/Lubumbashi', 'Africa/Lagos'],
};

export type GeoStatus = 'ok' | 'review' | 'blocked';
export type GeoConfidence = 'high' | 'medium' | 'low';

export interface GeoVerification {
  status: GeoStatus;
  confidence: GeoConfidence;
  countryCode: string | null;
  reasons: string[];
}

export interface VerifyInput {
  ip: string | null | undefined;
  declaredCountry: string;
  timezone?: string | null;
  languages?: string | null;
}

/**
 * Compare le pays déclaré aux signaux disponibles.
 * - pays IP différent → bloqué (signal fort) ;
 * - connexion anonymisée ou fuseau/langue incohérents → à étudier ;
 * - tout cohérent → accepté.
 */
export async function verifyCountry(input: VerifyInput): Promise<GeoVerification> {
  const geo = await lookupLocal(input.ip);
  const declared = input.declaredCountry.toUpperCase();
  const reasons: string[] = [...geo.reasons];

  if (geo.countryCode && geo.countryCode !== declared) {
    return {
      status: 'blocked',
      confidence: 'high',
      countryCode: geo.countryCode,
      reasons: [...reasons, `ip_pays:${geo.countryCode}`],
    };
  }

  if (!geo.countryCode) {
    return {
      status: 'review',
      confidence: 'low',
      countryCode: null,
      reasons: [...reasons, 'ip_inconnue'],
    };
  }

  if (geo.suspicious) {
    return {
      status: 'review',
      confidence: 'low',
      countryCode: geo.countryCode,
      reasons: [...reasons, 'connexion_anonymisee'],
    };
  }

  if (input.timezone) {
    const allowed = MARKET_TIMEZONES[declared] ?? [];
    if (allowed.length > 0 && !allowed.includes(input.timezone)) {
      reasons.push(`fuseau:${input.timezone}`);
    }
  }

  // Langue : signal faible, pertinent uniquement pour nos marchés francophones.
  if (
    MARKET_TIMEZONES[declared] &&
    input.languages &&
    !/(^|,)fr(-|$)/i.test(input.languages)
  ) {
    reasons.push('langue_incoherente');
  }

  const conflict = reasons.some((reason) => reason.startsWith('fuseau:') || reason === 'langue_incoherente');
  return {
    status: conflict ? 'review' : 'ok',
    confidence: conflict ? 'medium' : 'high',
    countryCode: geo.countryCode,
    reasons,
  };
}
