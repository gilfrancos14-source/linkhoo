-- Stockage PII durable (remplace le stockage m�moire).
CREATE TABLE IF NOT EXISTS pii_records (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL,
  data_encrypted TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pii_records_user_id ON pii_records(user_id);

CREATE TABLE IF NOT EXISTS pii_privacy_preferences (
  user_id TEXT PRIMARY KEY,
  data_retention_days INTEGER NOT NULL DEFAULT 365,
  anonymization BOOLEAN NOT NULL DEFAULT TRUE,
  consent_given BOOLEAN NOT NULL DEFAULT FALSE,
  consent_date TIMESTAMPTZ,
  deletion_requests JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
