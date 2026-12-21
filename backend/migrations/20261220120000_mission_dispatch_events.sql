-- Plan B: dispatch/decline history + timeout config
CREATE TABLE IF NOT EXISTS mission_dispatch_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mission_id TEXT NOT NULL,
  driver_id TEXT NULL,
  event_type TEXT NOT NULL,
  reason TEXT NULL,
  meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_mission_dispatch_events_mission ON mission_dispatch_events(mission_id, created_at DESC);

ALTER TABLE taxi_market_settings
  ADD COLUMN IF NOT EXISTS dispatch_timeout_minutes INTEGER NOT NULL DEFAULT 30;

ALTER TABLE missions
  ADD COLUMN IF NOT EXISTS last_decline_reason TEXT NULL;
