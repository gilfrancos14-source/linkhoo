-- Configuration des providers de paiement (CinetPay / PawaPay) gérée depuis l'admin.
CREATE TABLE IF NOT EXISTS payment_provider_configs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider VARCHAR(20) NOT NULL UNIQUE CHECK (provider IN ('cinetpay', 'pawapay')),
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  encrypted_fields TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payment_provider_configs_provider
  ON payment_provider_configs (provider);

CREATE OR REPLACE FUNCTION update_payment_provider_configs_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS update_payment_provider_configs_updated_at ON payment_provider_configs;
CREATE TRIGGER update_payment_provider_configs_updated_at
  BEFORE UPDATE ON payment_provider_configs
  FOR EACH ROW EXECUTE FUNCTION update_payment_provider_configs_updated_at();
