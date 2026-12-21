-- Audit des changements de configuration providers paiement
CREATE TABLE IF NOT EXISTS payment_provider_config_audits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider VARCHAR(20) NOT NULL CHECK (provider IN ('cinetpay', 'pawapay')),
  action VARCHAR(20) NOT NULL CHECK (action IN ('upsert', 'delete', 'test')),
  actor_admin_id UUID NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_payment_provider_config_audits_provider_created
  ON payment_provider_config_audits (provider, created_at DESC);
