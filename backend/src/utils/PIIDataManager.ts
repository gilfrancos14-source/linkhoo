import crypto from 'crypto';
import { Response, NextFunction } from 'express';
import type { AuthRequest } from '../middleware/authMiddleware';
import { dbAdmin } from '../config/db';

interface PII {
  id: string;
  userId: string;
  type: string;
  data: any;
  encrypted: boolean;
  createdAt: Date;
  updatedAt: Date;
}

interface PrivacyPreferences {
  userId: string;
  dataRetention: number;
  anonymization: boolean;
  deletionRequests: Date[];
  consentGiven: boolean;
  consentDate: Date | null;
}

function parseDate(value: unknown): Date {
  if (value instanceof Date) return value;
  if (typeof value === 'string' || typeof value === 'number') return new Date(value);
  return new Date();
}

export class PIIDataManager {
  private encryptionKey: string;
  private algorithm = 'aes-256-gcm' as const;

  constructor(encryptionKey: string) {
    this.encryptionKey = encryptionKey;
  }

  async storePII(userId: string, type: string, data: any): Promise<PII> {
    const id = this.generateId();
    const now = new Date();
    const encryptedData = this.encryptData(JSON.stringify(data));

    const { error } = await dbAdmin.from('pii_records').insert({
      id,
      user_id: userId,
      type,
      data_encrypted: encryptedData,
      created_at: now.toISOString(),
      updated_at: now.toISOString(),
    });
    if (error) throw error;

    return { id, userId, type, data, encrypted: true, createdAt: now, updatedAt: now };
  }

  async getPII(piiId: string, userId: string): Promise<PII | null> {
    const { data, error } = await dbAdmin
      .from('pii_records')
      .select('id, user_id, type, data_encrypted, created_at, updated_at')
      .eq('id', piiId)
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw error;
    if (!data) return null;
    return this.rowToPII(data as Record<string, unknown>);
  }

  async listForUser(userId: string): Promise<PII[]> {
    const { data, error } = await dbAdmin
      .from('pii_records')
      .select('id, user_id, type, data_encrypted, created_at, updated_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return ((data as Record<string, unknown>[] | null) ?? []).map((row) => this.rowToPII(row));
  }

  async updatePII(piiId: string, userId: string, newData: any): Promise<PII | null> {
    const existing = await this.getPII(piiId, userId);
    if (!existing) return null;
    const now = new Date();
    const encryptedData = this.encryptData(JSON.stringify(newData));
    const { error } = await dbAdmin
      .from('pii_records')
      .update({ data_encrypted: encryptedData, updated_at: now.toISOString() })
      .eq('id', piiId)
      .eq('user_id', userId);
    if (error) throw error;
    return { ...existing, data: newData, updatedAt: now };
  }

  async deletePII(piiId: string, userId: string): Promise<boolean> {
    const { data, error } = await dbAdmin
      .from('pii_records')
      .delete()
      .eq('id', piiId)
      .eq('user_id', userId)
      .select('id')
      .maybeSingle();
    if (error) throw error;
    return !!data;
  }

  async anonymizePII(piiId: string, userId: string): Promise<PII | null> {
    const existing = await this.getPII(piiId, userId);
    if (!existing) return null;
    const anonymizedData = { anonymized: true, originalType: existing.type, anonymizedAt: new Date().toISOString() };
    const now = new Date();
    const encryptedData = this.encryptData(JSON.stringify(anonymizedData));
    const { error } = await dbAdmin
      .from('pii_records')
      .update({ data_encrypted: encryptedData, updated_at: now.toISOString() })
      .eq('id', piiId)
      .eq('user_id', userId);
    if (error) throw error;
    return { ...existing, data: anonymizedData, updatedAt: now };
  }

  async setPrivacyPreferences(userId: string, preferences: Partial<PrivacyPreferences>): Promise<void> {
    const existing = await this.getPrivacyPreferences(userId);
    const now = new Date();
    const next: PrivacyPreferences = {
      userId,
      dataRetention: preferences.dataRetention ?? existing?.dataRetention ?? 365,
      anonymization: preferences.anonymization ?? existing?.anonymization ?? true,
      deletionRequests: preferences.deletionRequests ?? existing?.deletionRequests ?? [],
      consentGiven: preferences.consentGiven ?? existing?.consentGiven ?? false,
      consentDate: preferences.consentGiven ? now : (preferences.consentDate ?? existing?.consentDate ?? now),
    };

    const payload = {
      user_id: userId,
      data_retention_days: next.dataRetention,
      anonymization: next.anonymization,
      consent_given: next.consentGiven,
      consent_date: next.consentDate ? next.consentDate.toISOString() : null,
      deletion_requests: next.deletionRequests.map((d) => d.toISOString()),
      updated_at: now.toISOString(),
    };

    const { error } = await dbAdmin
      .from('pii_privacy_preferences')
      .upsert(payload, { onConflict: 'user_id' });
    if (error) throw error;
  }

  async getPrivacyPreferences(userId: string): Promise<PrivacyPreferences | null> {
    const { data, error } = await dbAdmin
      .from('pii_privacy_preferences')
      .select('user_id, data_retention_days, anonymization, consent_given, consent_date, deletion_requests')
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const row = data as Record<string, unknown>;
    const deletionRequestsRaw = Array.isArray(row.deletion_requests) ? row.deletion_requests : [];
    return {
      userId: String(row.user_id),
      dataRetention: Number(row.data_retention_days ?? 365),
      anonymization: Boolean(row.anonymization),
      consentGiven: Boolean(row.consent_given),
      consentDate: row.consent_date ? parseDate(row.consent_date) : null,
      deletionRequests: deletionRequestsRaw.map((v) => parseDate(v)),
    };
  }

  async requestDataDeletion(userId: string): Promise<void> {
    const prefs = await this.getPrivacyPreferences(userId);
    const now = new Date();
    const deletionRequests = [...(prefs?.deletionRequests ?? []), now];
    await this.setPrivacyPreferences(userId, { deletionRequests });

    const { error } = await dbAdmin.from('pii_records').delete().eq('user_id', userId);
    if (error) throw error;
  }

  async cleanupExpiredData(): Promise<void> {
    const { data: prefsRows, error: prefsError } = await dbAdmin
      .from('pii_privacy_preferences')
      .select('user_id, data_retention_days');
    if (prefsError) throw prefsError;

    const retentionByUser = new Map<string, number>();
    for (const row of (prefsRows as Record<string, unknown>[] | null) ?? []) {
      retentionByUser.set(String(row.user_id), Number(row.data_retention_days ?? 365));
    }

    const { data: rows, error } = await dbAdmin
      .from('pii_records')
      .select('id, user_id, created_at');
    if (error) throw error;

    const now = Date.now();
    const toDelete: string[] = [];
    for (const row of (rows as Record<string, unknown>[] | null) ?? []) {
      const userId = String(row.user_id);
      const retentionDays = retentionByUser.get(userId) ?? 365;
      const createdAt = parseDate(row.created_at).getTime();
      const expiresAt = createdAt + retentionDays * 24 * 60 * 60 * 1000;
      if (now > expiresAt) toDelete.push(String(row.id));
    }

    if (toDelete.length > 0) {
      const { error: delError } = await dbAdmin.from('pii_records').delete().in('id', toDelete);
      if (delError) throw delError;
    }
  }

  private rowToPII(row: Record<string, unknown>): PII {
    return {
      id: String(row.id),
      userId: String(row.user_id),
      type: String(row.type),
      data: this.decryptToJson(row.data_encrypted),
      encrypted: true,
      createdAt: parseDate(row.created_at),
      updatedAt: parseDate(row.updated_at),
    };
  }

  private encryptData(data: string): string {
    const key = this.deriveKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv(this.algorithm, key, iv);
    const encrypted = Buffer.concat([cipher.update(data, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return iv.toString('hex') + ':' + tag.toString('hex') + ':' + encrypted.toString('hex');
  }

  private decryptData(encryptedData: string): string {
    const [ivHex, tagHex, ciphertextHex] = encryptedData.split(':');
    if (!ivHex || !tagHex || !ciphertextHex) throw new Error('Format de données chiffrées invalide');
    const key = this.deriveKey();
    const decipher = crypto.createDecipheriv(this.algorithm, key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    return Buffer.concat([decipher.update(Buffer.from(ciphertextHex, 'hex')), decipher.final()]).toString('utf8');
  }

  private deriveKey(): Buffer {
    return crypto.scryptSync(this.encryptionKey, 'ilehya-pii-salt', 32);
  }

  private decryptToJson(stored: unknown): unknown {
    if (typeof stored !== 'string') return stored;
    try { return JSON.parse(this.decryptData(stored)); } catch { return this.decryptData(stored); }
  }

  private generateId(): string {
    return crypto.randomUUID();
  }
}

const encryptionKey = process.env.PII_ENCRYPTION_KEY?.trim();
if (!encryptionKey) {
  console.warn(
    '[SECURITY] PII_ENCRYPTION_KEY absente : clé éphémère générée pour ce process. ' +
      'Définissez PII_ENCRYPTION_KEY en production (voir .env.example).',
  );
}
const piiDataManager = new PIIDataManager(encryptionKey || crypto.randomBytes(32).toString('hex'));

export const detectAndStorePII = async (req: AuthRequest, _res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.actor?.clerkUserId ?? req.user?.id ?? req.auth?.userId;
    if (!userId) { next(); return; }

    const piiFields = ['email', 'phone', 'address', 'ssn', 'idNumber'];
    const detectedPII: { [key: string]: any } = {};

    for (const field of piiFields) {
      if (req.body[field]) {
        detectedPII[field] = req.body[field];
        await piiDataManager.storePII(userId, field, req.body[field]);
        req.body[field] = '[REDACTED]';
      }
    }

    if (Object.keys(detectedPII).length > 0) {
      (req as any).detectedPII = detectedPII;
    }
    next();
  } catch (error) {
    console.error('Error detecting and storing PII:', error);
    next();
  }
};

export const gdprCompliance = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.actor?.clerkUserId ?? req.user?.id ?? req.auth?.userId;
    if (!userId) { next(); return; }
    const preferences = await piiDataManager.getPrivacyPreferences(userId);
    if (!preferences?.consentGiven) {
      res.status(403).json({ error: 'User has not given consent for data processing' });
      return;
    }
    next();
  } catch (error) {
    console.error('Error in GDPR compliance:', error);
    next();
  }
};

export const dataSubjectRights = async (req: AuthRequest, res: Response, _next: NextFunction): Promise<void> => {
  try {
    const { action } = req.params;
    const userId = req.actor?.clerkUserId ?? req.user?.id ?? req.auth?.userId;
    if (!userId) { res.status(401).json({ error: 'Authentication required' }); return; }

    switch (action) {
      case 'access':
        res.json({ pii: await piiDataManager.listForUser(userId) });
        return;
      case 'delete':
        await piiDataManager.requestDataDeletion(userId);
        res.json({ message: 'Data deletion request processed' });
        return;
      case 'anonymize': {
        const piiList = await piiDataManager.listForUser(userId);
        for (const pii of piiList) {
          await piiDataManager.anonymizePII(pii.id, userId);
        }
        res.json({ message: 'PII data anonymized' });
        return;
      }
      default:
        res.status(400).json({ error: 'Invalid action' });
        return;
    }
  } catch (error) {
    console.error('Error in data subject rights:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

export default piiDataManager;
