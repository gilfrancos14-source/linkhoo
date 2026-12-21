/**
 * Configuration Google Maps (distance/prix taxi), gérée depuis l'admin.
 * Stockée en DB (table integration_provider_configs), clé API chiffrée.
 */
import crypto from 'crypto';
import { z } from 'zod';
import { dbAdmin } from './db';

export type DistanceConfigErrorCode = 'INVALID_CONFIG' | 'CONFIG_SAVE_FAILED' | 'CONFIG_LOAD_FAILED';

export class DistanceConfigError extends Error {
  readonly code: DistanceConfigErrorCode;
  readonly status: number;

  constructor(code: DistanceConfigErrorCode, message: string, status = 400) {
    super(message);
    this.name = 'DistanceConfigError';
    this.code = code;
    this.status = status;
  }
}

export const GoogleMapsDistanceConfigSchema = z.object({
  enabled: z.boolean().default(false),
  apiKey: z.string().optional().default(''),
  timeoutMs: z.coerce.number().min(1000).max(30000).default(8000),
});

export type GoogleMapsDistanceConfig = z.infer<typeof GoogleMapsDistanceConfigSchema>;

export type DistanceProviderName = 'google_maps';

const PROVIDER = 'google_maps_distance' as const;
const ENCRYPTED_FIELDS: Array<keyof GoogleMapsDistanceConfig> = ['apiKey'];

function getConfigSecret(): string {
  const raw = process.env.ADMIN_CONFIG_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || 'dev-insecure-change-me';
  return crypto.createHash('sha256').update(String(raw)).digest('hex').slice(0, 32);
}

function isEncryptedPayload(value: unknown): value is { __enc: 'v1'; iv: string; tag: string; data: string } {
  return !!value && typeof value === 'object' && (value as any).__enc === 'v1'
    && typeof (value as any).iv === 'string'
    && typeof (value as any).tag === 'string'
    && typeof (value as any).data === 'string';
}

function encryptString(plain: string): { __enc: 'v1'; iv: string; tag: string; data: string } {
  const iv = crypto.randomBytes(12);
  const key = Buffer.from(getConfigSecret(), 'utf8');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { __enc: 'v1', iv: iv.toString('base64'), tag: tag.toString('base64'), data: encrypted.toString('base64') };
}

function decryptString(payload: { iv: string; tag: string; data: string }): string {
  const key = Buffer.from(getConfigSecret(), 'utf8');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(payload.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(payload.tag, 'base64'));
  const decrypted = Buffer.concat([decipher.update(Buffer.from(payload.data, 'base64')), decipher.final()]);
  return decrypted.toString('utf8');
}

function encryptConfigFields(config: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...config };
  for (const field of ENCRYPTED_FIELDS) {
    const value = out[field as string];
    if (typeof value === 'string' && value.trim()) out[field as string] = encryptString(value);
  }
  return out;
}

function decryptConfigFields(config: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...config };
  for (const field of ENCRYPTED_FIELDS) {
    const value = out[field as string];
    if (isEncryptedPayload(value)) {
      try { out[field as string] = decryptString(value); }
      catch { out[field as string] = ''; }
    }
  }
  return out;
}

function maskSecret(value?: string | null): string | undefined {
  if (!value) return undefined;
  const v = String(value);
  if (v.length <= 6) return '***';
  return `${v.slice(0, 3)}***${v.slice(-3)}`;
}

export async function saveGoogleMapsDistanceConfig(config: GoogleMapsDistanceConfig): Promise<void> {
  const validated = GoogleMapsDistanceConfigSchema.parse(config);
  if (validated.enabled && !validated.apiKey?.trim()) {
    throw new DistanceConfigError('INVALID_CONFIG', 'La clé API Google Maps est requise quand Google Maps est activé.', 400);
  }
  const encrypted = encryptConfigFields(validated as unknown as Record<string, unknown>);
  const { error } = await dbAdmin
    .from('integration_provider_configs')
    .upsert({
      provider: PROVIDER,
      config: encrypted,
      encrypted_fields: ENCRYPTED_FIELDS as unknown as string[],
      updated_at: new Date().toISOString(),
    }, { onConflict: 'provider' });
  if (error) {
    throw new DistanceConfigError('CONFIG_SAVE_FAILED', `Impossible de sauvegarder: ${error.message}`, 500);
  }
}

export async function getGoogleMapsDistanceConfig(opts?: { revealSecrets?: boolean }): Promise<GoogleMapsDistanceConfig | null> {
  const { data, error } = await dbAdmin
    .from('integration_provider_configs')
    .select('config')
    .eq('provider', PROVIDER)
    .maybeSingle();
  if (error) {
    if (error.code === 'PGRST116' || error.code === '42P01') return null;
    throw new DistanceConfigError('CONFIG_LOAD_FAILED', `Impossible de charger: ${error.message}`, 500);
  }
  if (!data?.config) return null;
  const decrypted = decryptConfigFields((data.config || {}) as Record<string, unknown>);
  const parsed = GoogleMapsDistanceConfigSchema.safeParse(decrypted);
  if (!parsed.success) return null;
  const cfg = parsed.data;
  if (!opts?.revealSecrets) {
    return { ...cfg, apiKey: maskSecret(cfg.apiKey) || '' };
  }
  return cfg;
}

export async function getResolvedGoogleMapsDistanceConfig(): Promise<GoogleMapsDistanceConfig> {
  const db = await getGoogleMapsDistanceConfig({ revealSecrets: true }).catch(() => null);
  const envKey = (process.env.GOOGLE_MAPS_API_KEY || '').trim();
  const envEnabled = String(process.env.GOOGLE_MAPS_DISTANCE_ENABLED || '').trim().toLowerCase();
  const enabledFromEnv = envEnabled === 'true' ? true : envEnabled === 'false' ? false : undefined;
  return {
    enabled: db?.enabled ?? enabledFromEnv ?? Boolean(envKey),
    apiKey: db?.apiKey?.trim() || envKey,
    timeoutMs: db?.timeoutMs ?? (Number(process.env.GOOGLE_MAPS_TIMEOUT_MS) || 8000),
  };
}

/** Clé Google configurée dans l'admin (ou via env), réutilisable par géocodage/ETA. */
export async function getGoogleMapsApiKey(): Promise<string> {
  const cfg = await getResolvedGoogleMapsDistanceConfig().catch(() => null);
  return String(cfg?.apiKey || '').trim();
}

export async function testGoogleMapsDistanceConnection(override?: {
  enabled?: boolean;
  apiKey?: string;
  timeoutMs?: number;
}): Promise<{ success: boolean; message: string; details?: unknown }> {
  const base = await getResolvedGoogleMapsDistanceConfig();
  const overrideKey = typeof override?.apiKey === 'string' ? override.apiKey.trim() : '';
  const apiKey = overrideKey && !overrideKey.includes('***') ? overrideKey : base.apiKey;
  const cfg = {
    ...base,
    apiKey,
    timeoutMs: Number(override?.timeoutMs) > 0 ? Number(override?.timeoutMs) : base.timeoutMs,
  };
  if (!cfg.apiKey) return { success: false, message: 'Clé API Google Maps manquante.' };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Math.min(cfg.timeoutMs, 10000));
  try {
    // Simple route Cotonou -> Cotonou airport area (short deterministic check)
    const body = {
      origin: { location: { latLng: { latitude: 6.3703, longitude: 2.3912 } } },
      destination: { location: { latLng: { latitude: 6.3654, longitude: 2.4183 } } },
      travelMode: 'DRIVE',
      routingPreference: 'TRAFFIC_UNAWARE',
      computeAlternativeRoutes: false,
      units: 'METRIC',
    };
    const res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'content-type': 'application/json',
        'X-Goog-Api-Key': cfg.apiKey,
        'X-Goog-FieldMask': 'routes.distanceMeters,routes.duration',
      },
      body: JSON.stringify(body),
    });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = json?.error?.message || json?.error?.status || `HTTP ${res.status}`;
      return { success: false, message: `Echec Google Routes API: ${msg}`, details: { status: res.status, error: json?.error?.status } };
    }
    const meters = json?.routes?.[0]?.distanceMeters;
    if (!Number.isFinite(Number(meters))) {
      return { success: false, message: 'Réponse Google invalide (distance manquante).', details: json };
    }
    return { success: true, message: `Connexion OK (distance test: ${Math.round(Number(meters))} m).`, details: { distanceMeters: Number(meters) } };
  } catch (e: any) {
    const msg = e?.name === 'AbortError' ? 'Timeout lors du test Google Maps.' : (e?.message || 'Erreur inconnue');
    return { success: false, message: msg };
  } finally {
    clearTimeout(timeout);
  }
}
