/**
 * Configuration des providers de paiement (CinetPay, PawaPay).
 *
 * Stocke la config en DB (table payment_provider_configs) pour permettre
 * à un admin de configurer sans intervention développeur.
 * Les champs sensibles sont chiffrés (AES-256-GCM) avant stockage.
 */

import crypto from 'crypto';
import { z } from 'zod';
import { dbAdmin } from './db';
import { PaymentServiceError } from '../payments/errors';

export const CinetpayConfigSchema = z.object({
  apiKey: z.string().min(1, "L'API key est requise"),
  siteId: z.string().min(1, 'Le site ID est requis'),
  secretKey: z.string().min(1, 'La secret key est requise'),
  env: z.enum(['sandbox', 'production']).default('sandbox'),
  baseUrl: z.string().url('URL invalide').default('https://api-checkout.cinetpay.com'),
  timeoutMs: z.coerce.number().min(1000).max(60000).default(15000),
  applyEvents: z.boolean().default(true),
  returnUrl: z.string().url('URL de retour invalide').optional().or(z.literal('')),
  transfer: z.object({
    apiKey: z.string().optional().default(''),
    password: z.string().optional().default(''),
    baseUrl: z.string().url('URL de transfert invalide').default('https://client.cinetpay.com/v1'),
    timeoutMs: z.coerce.number().min(1000).max(60000).default(15000),
  }).optional(),
});

export const PawapayConfigSchema = z.object({
  apiKey: z.string().min(1, "L'API key est requise"),
  merchantId: z.string().min(1, 'Le merchant ID est requis'),
  env: z.enum(['sandbox', 'production']).default('sandbox'),
  webhookSecret: z.string().min(1, 'Le webhook secret est requis'),
  baseUrl: z.string().url('URL invalide').default('https://api.pawapay.io'),
  timeoutMs: z.coerce.number().min(1000).max(60000).default(15000),
  checkoutTtlMinutes: z.coerce.number().min(3).max(60).default(30),
  verifyCallbacks: z.boolean().default(true),
  applyEvents: z.boolean().default(true),
});

export type CinetpayConfig = z.infer<typeof CinetpayConfigSchema>;
export type PawapayConfig = z.infer<typeof PawapayConfigSchema>;
export type ProviderName = 'cinetpay' | 'pawapay';

interface ProviderConfigRow {
  id: string;
  provider: ProviderName;
  config: Record<string, unknown>;
  encrypted_fields: string[] | null;
  created_at: string;
  updated_at: string;
}

const ENC_PREFIX = 'enc:v1:';

function getSecret(): Buffer {
  const raw = process.env.ADMIN_CONFIG_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || 'dev-insecure-change-me';
  return crypto.scryptSync(raw, 'ilehya-payment-config', 32);
}

function encryptField(value: string): string {
  if (!value) return value;
  if (value.startsWith(ENC_PREFIX)) return value;
  const key = getSecret();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ENC_PREFIX + Buffer.concat([iv, tag, enc]).toString('base64');
}

function decryptField(value: string): string {
  if (!value || !value.startsWith(ENC_PREFIX)) return value;
  const key = getSecret();
  const buf = Buffer.from(value.slice(ENC_PREFIX.length), 'base64');
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const enc = buf.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
}

function getEncryptedFields(provider: ProviderName): string[] {
  return provider === 'cinetpay'
    ? ['secretKey', 'transfer.password']
    : ['webhookSecret', 'apiKey'];
}

function getNested(obj: any, path: string): unknown {
  return path.split('.').reduce((acc, k) => (acc == null ? acc : acc[k]), obj);
}
function setNested(obj: any, path: string, value: unknown) {
  const parts = path.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!cur[parts[i]] || typeof cur[parts[i]] !== 'object') cur[parts[i]] = {};
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = value;
}

export async function saveProviderConfig(
  provider: ProviderName,
  config: Record<string, unknown>,
): Promise<void> {
  const schema = provider === 'cinetpay' ? CinetpayConfigSchema : PawapayConfigSchema;
  const validated = schema.parse(config) as Record<string, unknown>;

  // Preserve existing secrets if admin sends empty placeholder
  const existing = await getProviderConfig<Record<string, unknown>>(provider, true);
  const encryptedFields = getEncryptedFields(provider);
  const toStore: any = JSON.parse(JSON.stringify(validated));

  for (const field of encryptedFields) {
    const incoming = getNested(toStore, field);
    const isMasked = typeof incoming === 'string' && incoming.trim() === '********';
    if ((typeof incoming === 'string' && incoming.trim() === '') || isMasked) {
      if (existing) {
        const prev = getNested(existing, field);
        if (typeof prev === 'string' && prev) {
          setNested(toStore, field, prev); // keep existing (already encrypted in DB? no, getProviderConfig decrypts when includeSecrets=true)
        }
      }
    }
    const val = getNested(toStore, field);
    if (typeof val === 'string' && val && !val.startsWith(ENC_PREFIX)) {
      // If we kept existing secret, it came back decrypted (includeSecrets=true) so encrypt it.
      // If it's a new value, encrypt it too.
      setNested(toStore, field, encryptField(val));
    }
  }

  const now = new Date().toISOString();
  const { error } = await dbAdmin
    .from('payment_provider_configs')
    .upsert({
      provider,
      config: toStore,
      encrypted_fields: encryptedFields,
      updated_at: now,
    }, { onConflict: 'provider' });

  if (error) {
    throw new PaymentServiceError(
      'PAYMENT_UPDATE_FAILED',
      `Impossible de sauvegarder la configuration ${provider}: ${error.message}`,
      500,
      { provider }
    );
  }
}

export async function getProviderConfig<T extends Record<string, unknown>>(
  provider: ProviderName,
  includeSecrets = false
): Promise<T | null> {
  const { data, error } = await dbAdmin
    .from('payment_provider_configs')
    .select('config, encrypted_fields')
    .eq('provider', provider)
    .maybeSingle();

  if (error) {
    const msg = error.message || '';
    if (msg.toLowerCase().includes('relation') && msg.toLowerCase().includes('does not exist')) {
      return null;
    }
    throw new PaymentServiceError(
      'PAYMENT_FETCH_FAILED',
      `Impossible de charger la configuration ${provider}: ${error.message}`,
      500,
      { provider }
    );
  }
  if (!data) return null;

  const row = data as Pick<ProviderConfigRow, 'config' | 'encrypted_fields'>;
  const config: any = JSON.parse(JSON.stringify(row.config || {}));
  const encryptedFields = row.encrypted_fields || getEncryptedFields(provider);

  for (const field of encryptedFields) {
    const val = getNested(config, field);
    if (typeof val === 'string' && val) {
      const decrypted = decryptField(val);
      // For API responses, mask secrets unless explicitly requested
      setNested(config, field, includeSecrets ? decrypted : (decrypted ? '********' : ''));
    }
  }

  return config as T;
}

export async function testProviderConnection(
  provider: ProviderName,
  config: Record<string, unknown>
): Promise<{ success: boolean; message?: string; details?: unknown }> {
  try {
    if (provider === 'cinetpay') {
      const validated = CinetpayConfigSchema.parse(config);
      // Basic structural validation + optional live auth check for transfer if provided.
      const hasTransfer = !!(validated.transfer?.apiKey && validated.transfer?.password);
      if (hasTransfer) {
        try {
          const { CinetpayTransferClient } = await import('../payments/cinetpay/transferClient');
          const client: any = new (CinetpayTransferClient as any)({
            apiKey: validated.transfer!.apiKey!,
            password: validated.transfer!.password!,
            baseUrl: validated.transfer?.baseUrl || 'https://client.cinetpay.com/v1',
            timeoutMs: validated.transfer?.timeoutMs || 15000,
          });
          if (typeof client.auth === 'function') {
            await client.auth();
          } else if (typeof client.ensureValidToken === 'function') {
            await client.ensureValidToken();
          }
          return { success: true, message: 'Configuration valide (auth transfert OK).', details: { env: validated.env, transferAuth: true } };
        } catch (e: any) {
          return { success: false, message: `Auth transfert échouée: ${e?.message || 'erreur'}`, details: { env: validated.env, transferAuth: false } };
        }
      }
      return { success: true, message: 'Configuration valide (checkout). Ajoutez les clés transfert pour tester les remboursements.', details: { env: validated.env, transferConfigured: false } };
    }

    const validated = PawapayConfigSchema.parse(config);
    try {
      const { PawapayClient } = await import('../payments/pawapay/client');
      const client: any = new (PawapayClient as any)({
        baseUrl: (validated.baseUrl || (validated.env === 'production' ? 'https://api.pawapay.io' : 'https://api.sandbox.pawapay.io')).replace(/\/+$/, ''),
        apiKey: validated.apiKey,
        merchantId: validated.merchantId,
        environment: validated.env === 'production' ? 'production' : 'sandbox',
        verifyCallbacks: validated.verifyCallbacks !== false,
        timeoutMs: validated.timeoutMs || 15000,
        checkoutTtlMinutes: validated.checkoutTtlMinutes || 30,
        applyEvents: validated.applyEvents !== false,
      });
      if (typeof client.getPublicKeys === 'function') {
        await client.getPublicKeys();
        return { success: true, message: 'Connexion PawaPay OK (clés publiques récupérées).', details: { env: validated.env, api: true } };
      }
    } catch (e: any) {
      return { success: false, message: `Test PawaPay ?chou?: ${e?.message || 'erreur API'}`, details: { env: validated.env } };
    }
    return { success: true, message: 'Configuration PawaPay valide (validation locale).', details: { env: validated.env } };
  } catch (error) {
    return {
      success: false,
      message: error instanceof Error ? error.message : 'Erreur inconnue',
      details: { error: error instanceof Error ? error.message : String(error) }
    };
  }
}

export async function listProviderConfigs(): Promise<Array<{
  provider: ProviderName;
  hasConfig: boolean;
  lastUpdated: string | null;
  status: 'active' | 'inactive' | 'error';
  source: 'db' | 'env' | 'none';
}>> {
  const { data, error } = await dbAdmin
    .from('payment_provider_configs')
    .select('provider, updated_at');

  if (error) {
    // If table doesn't exist yet, return empty status instead of crashing the admin page
    const msg = error.message || '';
    if (msg.toLowerCase().includes('relation') && msg.toLowerCase().includes('does not exist')) {
      return (['cinetpay', 'pawapay'] as ProviderName[]).map((provider) => ({ provider, hasConfig: false, lastUpdated: null, status: 'inactive' as const, source: (process.env[provider === 'cinetpay' ? 'CINETPAY_API_KEY' : 'PAWAPAY_API_KEY'] ? 'env' : 'none') as 'db' | 'env' | 'none' }));
    }
    throw new PaymentServiceError('PAYMENT_FETCH_FAILED', `Impossible de lister les configurations: ${error.message}`, 500);
  }

  const configs = (data as Pick<ProviderConfigRow, 'provider' | 'updated_at'>[] | null) || [];
  return (['cinetpay', 'pawapay'] as ProviderName[]).map((provider) => {
    const row = configs.find((c) => c.provider === provider);
    const envConfigured = provider === 'cinetpay' ? !!process.env.CINETPAY_API_KEY : !!process.env.PAWAPAY_API_KEY;
    return {
      provider,
      hasConfig: !!row || envConfigured,
      lastUpdated: row?.updated_at || null,
      status: row ? ('active' as const) : envConfigured ? ('active' as const) : ('inactive' as const),
      source: row ? ('db' as const) : envConfigured ? ('env' as const) : ('none' as const),
    };
  });
}

export async function deleteProviderConfig(provider: ProviderName): Promise<void> {
  const { error } = await dbAdmin
    .from('payment_provider_configs')
    .delete()
    .eq('provider', provider);

  if (error) {
    throw new PaymentServiceError('PAYMENT_UPDATE_FAILED', `Impossible de supprimer la configuration ${provider}: ${error.message}`, 500, { provider });
  }
}


export async function logProviderConfigAudit(input: {
  provider: ProviderName;
  action: 'upsert' | 'delete' | 'test';
  actorAdminId?: string | null;
  details?: Record<string, unknown>;
}): Promise<void> {
  try {
    await dbAdmin.from('payment_provider_config_audits').insert({
      provider: input.provider,
      action: input.action,
      actor_admin_id: input.actorAdminId || null,
      details: input.details || {},
    });
  } catch {
    // audit non bloquant
  }
}

export async function listProviderConfigAudits(provider?: ProviderName): Promise<Array<Record<string, unknown>>> {
  try {
    let q = dbAdmin.from('payment_provider_config_audits').select('id, provider, action, actor_admin_id, details, created_at').order('created_at', { ascending: false }).limit(20);
    if (provider) q = q.eq('provider', provider);
    const { data, error } = await q;
    if (error) return [];
    return (data as Array<Record<string, unknown>>) || [];
  } catch {
    return [];
  }
}
