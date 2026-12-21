-- Configuration des integrations (distance/routing, etc.) geree depuis l'admin.
CREATE TABLE IF NOT EXISTS integration_provider_configs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider VARCHAR(40) NOT NULL UNIQUE,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  encrypted_fields TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_integration_provider_configs_provider
  ON integration_provider_configs (provider);

CREATE OR REPLACE FUNCTION update_integration_provider_configs_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS update_integration_provider_configs_updated_at ON integration_provider_configs;
CREATE TRIGGER update_integration_provider_configs_updated_at
  BEFORE UPDATE ON integration_provider_configs
  FOR EACH ROW EXECUTE FUNCTION update_integration_provider_configs_updated_at();
