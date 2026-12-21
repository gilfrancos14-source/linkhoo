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
