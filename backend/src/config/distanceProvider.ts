/**
 * Configuration Google Maps (distance/prix taxi + clés cartes), stockée en DB.
 * La clé serveur (apiKey) est chiffrée ; les clés navigateur/mobile sont publiques.
 */
import crypto from 'crypto';
import { z } from 'zod';
import { dbAdmin } from './db';

export type DistanceConfigErrorCode = 'INVALID_CONFIG' | 'CONFIG_SAVE_FAILED' | 'CONFIG_LOAD_FAILED';
export class DistanceConfigError extends Error {
  constructor(public readonly code: DistanceConfigErrorCode, message: string, public readonly status = 400) {
    super(message);
    this.name = 'DistanceConfigError';
  }
}

export const GoogleMapsDistanceConfigSchema = z.object({
  enabled: z.boolean().default(false),
  apiKey: z.string().optional().default(''), // serveur (secret)
  browserApiKey: z.string().optional().default(''), // web (public)
  mobileApiKey: z.string().optional().default(''), // android (public)
  iosApiKey: z.string().optional().default(''), // ios (public)
  timeoutMs: z.coerce.number().min(1000).max(30000).default(8000),
});
export type GoogleMapsDistanceConfig = z.infer<typeof GoogleMapsDistanceConfigSchema>;

const PROVIDER = 'google_maps_distance' as const;
const ENCRYPTED_FIELDS = ['apiKey'] as const;
type EncPayload = { __enc: 'v1'; iv: string; tag: string; data: string };

const keyBuf = () =>
  Buffer.from(crypto.createHash('sha256').update(String(process.env.ADMIN_CONFIG_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || 'dev-insecure-change-me')).digest('hex').slice(0, 32), 'utf8');

const isEnc = (v: unknown): v is EncPayload =>
  !!v && typeof v === 'object' && (v as any).__enc === 'v1' && ['iv', 'tag', 'data'].every((k) => typeof (v as any)[k] === 'string');

function encryptString(plain: string): EncPayload {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyBuf(), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return { __enc: 'v1', iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
}
function decryptString(p: EncPayload): string {
  const decipher = crypto.createDecipheriv('aes-256-gcm', keyBuf(), Buffer.from(p.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(p.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(p.data, 'base64')), decipher.final()]).toString('utf8');
}

function cryptConfig(config: Record<string, unknown>, mode: 'enc' | 'dec'): Record<string, unknown> {
  const out = { ...config };
  for (const field of ENCRYPTED_FIELDS) {
    const value = out[field];
    if (mode === 'enc' && typeof value === 'string' && value.trim()) out[field] = encryptString(value);
    if (mode === 'dec' && isEnc(value)) { try { out[field] = decryptString(value); } catch { out[field] = ''; } }
  }
  return out;
}

const maskSecret = (v?: string | null) => {
  const s = String(v || '');
  return !s ? '' : s.length <= 6 ? '***' : `${s.slice(0, 3)}***${s.slice(-3)}`;
};

export async function saveGoogleMapsDistanceConfig(config: GoogleMapsDistanceConfig): Promise<void> {
  const validated = GoogleMapsDistanceConfigSchema.parse(config);
  if (validated.enabled && !validated.apiKey?.trim()) {
    throw new DistanceConfigError('INVALID_CONFIG', 'La clé API Google Maps est requise quand Google Maps est activé.', 400);
  }
  const { error } = await dbAdmin.from('integration_provider_configs').upsert({
    provider: PROVIDER,
    config: cryptConfig(validated as unknown as Record<string, unknown>, 'enc'),
    encrypted_fields: [...ENCRYPTED_FIELDS],
    updated_at: new Date().toISOString(),
  }, { onConflict: 'provider' });
  if (error) throw new DistanceConfigError('CONFIG_SAVE_FAILED', `Impossible de sauvegarder: ${error.message}`, 500);
}

export async function getGoogleMapsDistanceConfig(opts?: { revealSecrets?: boolean }): Promise<GoogleMapsDistanceConfig | null> {
  const { data, error } = await dbAdmin.from('integration_provider_configs').select('config').eq('provider', PROVIDER).maybeSingle();
  if (error) {
    if (error.code === 'PGRST116' || error.code === '42P01') return null;
    throw new DistanceConfigError('CONFIG_LOAD_FAILED', `Impossible de charger: ${error.message}`, 500);
  }
  if (!data?.config) return null;
  const parsed = GoogleMapsDistanceConfigSchema.safeParse(cryptConfig((data.config || {}) as Record<string, unknown>, 'dec'));
  if (!parsed.success) return null;
  return opts?.revealSecrets ? parsed.data : { ...parsed.data, apiKey: maskSecret(parsed.data.apiKey) };
}

export async function getResolvedGoogleMapsDistanceConfig(): Promise<GoogleMapsDistanceConfig> {
  const db = await getGoogleMapsDistanceConfig({ revealSecrets: true }).catch(() => null);
  const envKey = (process.env.GOOGLE_MAPS_API_KEY || '').trim();
  const envEnabled = String(process.env.GOOGLE_MAPS_DISTANCE_ENABLED || '').trim().toLowerCase();
  return {
    enabled: db?.enabled ?? (envEnabled === 'true' ? true : envEnabled === 'false' ? false : Boolean(envKey)),
    apiKey: db?.apiKey?.trim() || envKey,
    browserApiKey: db?.browserApiKey?.trim() || (process.env.GOOGLE_MAPS_BROWSER_KEY || '').trim(),
    mobileApiKey: db?.mobileApiKey?.trim() || (process.env.GOOGLE_MAPS_MOBILE_KEY || '').trim(),
    iosApiKey: db?.iosApiKey?.trim() || (process.env.GOOGLE_MAPS_IOS_KEY || '').trim(),
    timeoutMs: db?.timeoutMs ?? (Number(process.env.GOOGLE_MAPS_TIMEOUT_MS) || 8000),
  };
}

export async function getPublicGoogleMapsKeys(): Promise<{ browserApiKey: string; mobileApiKey: string; iosApiKey: string }> {
  const cfg = await getResolvedGoogleMapsDistanceConfig().catch(() => null);
  return {
    browserApiKey: String(cfg?.browserApiKey || '').trim(),
    mobileApiKey: String(cfg?.mobileApiKey || '').trim(),
    iosApiKey: String(cfg?.iosApiKey || '').trim(),
  };
}

/** Clé serveur Google (Routes/Geocoding), réutilisable côté backend. */
export async function getGoogleMapsApiKey(): Promise<string> {
  return String((await getResolvedGoogleMapsDistanceConfig().catch(() => null))?.apiKey || '').trim();
}

export async function testGoogleMapsDistanceConnection(override?: { enabled?: boolean; apiKey?: string; timeoutMs?: number }): Promise<{ success: boolean; message: string; details?: unknown }> {
  const base = await getResolvedGoogleMapsDistanceConfig();
  const overrideKey = typeof override?.apiKey === 'string' ? override.apiKey.trim() : '';
  const apiKey = overrideKey && !overrideKey.includes('***') ? overrideKey : base.apiKey;
  const timeoutMs = Number(override?.timeoutMs) > 0 ? Number(override?.timeoutMs) : base.timeoutMs;
  if (!apiKey) return { success: false, message: 'Clé API Google Maps manquante.' };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Math.min(timeoutMs, 10000));
  try {
    const res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST',
      signal: controller.signal,
      headers: { 'content-type': 'application/json', 'X-Goog-Api-Key': apiKey, 'X-Goog-FieldMask': 'routes.distanceMeters,routes.duration' },
      body: JSON.stringify({
        origin: { location: { latLng: { latitude: 6.3703, longitude: 2.3912 } } },
        destination: { location: { latLng: { latitude: 6.3654, longitude: 2.4183 } } },
        travelMode: 'DRIVE',
        routingPreference: 'TRAFFIC_UNAWARE',
        computeAlternativeRoutes: false,
        units: 'METRIC',
      }),
    });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) return { success: false, message: `Echec Google Routes API: ${json?.error?.message || json?.error?.status || `HTTP ${res.status}`}`, details: { status: res.status, error: json?.error?.status } };
    const meters = Number(json?.routes?.[0]?.distanceMeters);
    if (!Number.isFinite(meters)) return { success: false, message: 'Réponse Google invalide (distance manquante).', details: json };
    return { success: true, message: `Connexion OK (distance test: ${Math.round(meters)} m).`, details: { distanceMeters: meters } };
  } catch (e: any) {
    return { success: false, message: e?.name === 'AbortError' ? 'Timeout lors du test Google Maps.' : (e?.message || 'Erreur inconnue') };
  } finally {
    clearTimeout(timeout);
  }
}


export const OpenRouteServiceConfigSchema = z.object({
  enabled: z.boolean().default(false),
  apiKey: z.string().optional().default(''),
  timeoutMs: z.coerce.number().min(1000).max(30000).default(8000),
  baseUrl: z.string().optional().default('https://api.heigit.org/openrouteservice'),
  // off = ignore ORS, fallback = Google primary then ORS, primary_africa = ORS primary for African markets then Google
  mode: z.enum(['off', 'fallback', 'primary_africa']).default('fallback'),
});
export type OpenRouteServiceConfig = z.infer<typeof OpenRouteServiceConfigSchema>;
const ORS_PROVIDER = 'openrouteservice_distance' as const;

function normalizeOrsBaseUrl(raw: string): string {
  let u = String(raw || '').trim().replace(/\/+$/, '');
  if (!u) return 'https://api.heigit.org/openrouteservice';
  // Migration endpoint d?pr?ci? (410) -> nouvel endpoint HeiGIT
  if (u === 'https://api.openrouteservice.org' || u === 'https://api.openrouteservice.org/ors') {
    return 'https://api.heigit.org/openrouteservice';
  }
  // Si quelqu'un a mis le host heigit sans le pr?fixe service
  if (u === 'https://api.heigit.org') return 'https://api.heigit.org/openrouteservice';
  return u;
}

export async function saveOpenRouteServiceConfig(config: OpenRouteServiceConfig): Promise<void> {
  const validated = OpenRouteServiceConfigSchema.parse(config);
  if (validated.enabled && !validated.apiKey?.trim()) {
    throw new DistanceConfigError('INVALID_CONFIG', 'La clé API OpenRouteService est requise quand ORS est activé.', 400);
  }
  const { error } = await dbAdmin.from('integration_provider_configs').upsert({
    provider: ORS_PROVIDER,
    config: cryptConfig(validated as unknown as Record<string, unknown>, 'enc'),
    encrypted_fields: ['apiKey'],
    updated_at: new Date().toISOString(),
  }, { onConflict: 'provider' });
  if (error) throw new DistanceConfigError('CONFIG_SAVE_FAILED', `Impossible de sauvegarder: ${error.message}`, 500);
}

export async function getOpenRouteServiceConfig(opts?: { revealSecrets?: boolean }): Promise<OpenRouteServiceConfig | null> {
  const { data, error } = await dbAdmin.from('integration_provider_configs').select('config').eq('provider', ORS_PROVIDER).maybeSingle();
  if (error) {
    if (error.code === 'PGRST116' || error.code === '42P01') return null;
    throw new DistanceConfigError('CONFIG_LOAD_FAILED', `Impossible de charger: ${error.message}`, 500);
  }
  if (!data?.config) return null;
  const parsed = OpenRouteServiceConfigSchema.safeParse(cryptConfig((data.config || {}) as Record<string, unknown>, 'dec'));
  if (!parsed.success) return null;
  return opts?.revealSecrets ? parsed.data : { ...parsed.data, apiKey: maskSecret(parsed.data.apiKey) };
}

export async function getResolvedOpenRouteServiceConfig(): Promise<OpenRouteServiceConfig> {
  const db = await getOpenRouteServiceConfig({ revealSecrets: true }).catch(() => null);
  const envKey = (process.env.ORS_API_KEY || process.env.OPENROUTESERVICE_API_KEY || '').trim();
  const envEnabled = String(process.env.ORS_DISTANCE_ENABLED || '').trim().toLowerCase();
  const envMode = (process.env.ORS_DISTANCE_MODE || '').trim() as OpenRouteServiceConfig['mode'];
  const apiKey = db?.apiKey?.trim() || envKey;
  const mode = db?.mode ?? (['off', 'fallback', 'primary_africa'].includes(envMode) ? envMode : 'fallback');
  // Automatique : une clé ORS disponible + mode != off => activé en fallback.
  // (désactivation explicite possible via mode "off" ou ORS_DISTANCE_ENABLED=false)
  const envDisabled = envEnabled === 'false';
  const enabled = !envDisabled && mode !== 'off' && Boolean(apiKey);
  return {
    enabled,
    apiKey,
    timeoutMs: db?.timeoutMs ?? (Number(process.env.ORS_TIMEOUT_MS) || 8000),
    baseUrl: normalizeOrsBaseUrl(db?.baseUrl?.trim() || process.env.ORS_BASE_URL || 'https://api.heigit.org/openrouteservice'),
    mode,
  };
}

export async function testOpenRouteServiceConnection(override?: { enabled?: boolean; apiKey?: string; timeoutMs?: number; baseUrl?: string }): Promise<{ success: boolean; message: string; details?: unknown }> {
  const base = await getResolvedOpenRouteServiceConfig();
  const overrideKey = typeof override?.apiKey === 'string' ? override.apiKey.trim() : '';
  const apiKey = overrideKey && !overrideKey.includes('***') ? overrideKey : base.apiKey;
  const timeoutMs = Number(override?.timeoutMs) > 0 ? Number(override?.timeoutMs) : base.timeoutMs;
  const baseUrl = normalizeOrsBaseUrl(override?.baseUrl || base.baseUrl || 'https://api.heigit.org/openrouteservice');
  if (!apiKey) return { success: false, message: 'Clé API OpenRouteService manquante.' };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Math.min(timeoutMs, 10000));
  try {
    const res = await fetch(`${baseUrl}/v2/directions/driving-car`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'content-type': 'application/json', accept: 'application/json', Authorization: apiKey },
      body: JSON.stringify({ coordinates: [[2.3912, 6.3703], [2.4183, 6.3654]], instructions: false }),
    });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = json?.error?.message || json?.error || `HTTP ${res.status}`;
      return { success: false, message: `Échec OpenRouteService: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`, details: { status: res.status } };
    }
    const meters = Number(json?.routes?.[0]?.summary?.distance);
    if (!Number.isFinite(meters)) return { success: false, message: 'Réponse ORS invalide (distance manquante).', details: json };
    return { success: true, message: `Connexion OK (distance test: ${Math.round(meters)} m).`, details: { distanceMeters: meters } };
  } catch (e: any) {
    return { success: false, message: e?.name === 'AbortError' ? 'Timeout lors du test OpenRouteService.' : (e?.message || 'Erreur inconnue') };
  } finally {
    clearTimeout(timeout);
  }
}
