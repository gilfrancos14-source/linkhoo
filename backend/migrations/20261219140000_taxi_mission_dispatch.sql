-- Phase 2: mission decline / redispatch support
ALTER TABLE missions
  ADD COLUMN IF NOT EXISTS declined_driver_ids TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS dispatch_attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS expired_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS cancelled_reason TEXT NULL;

CREATE INDEX IF NOT EXISTS idx_missions_pending_dispatch
  ON missions (status, created_at DESC)
  WHERE status = 'pending';
