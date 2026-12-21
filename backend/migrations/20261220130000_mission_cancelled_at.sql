-- Plan B: cancellation timestamp for missions
ALTER TABLE missions ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ NULL;
