-- Multi-country routing: store market on mission (additive)
ALTER TABLE missions ADD COLUMN IF NOT EXISTS market TEXT;
CREATE INDEX IF NOT EXISTS idx_missions_market ON missions (market);
