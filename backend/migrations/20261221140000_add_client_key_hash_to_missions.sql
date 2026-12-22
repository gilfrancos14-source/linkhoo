-- Idempotence création mission taxi (rejeu = même mission)
ALTER TABLE missions ADD COLUMN IF NOT EXISTS client_key_hash VARCHAR(64);

CREATE UNIQUE INDEX IF NOT EXISTS idx_missions_client_key_hash_unique
  ON missions (client_key_hash)
  WHERE client_key_hash IS NOT NULL;