-- Driver payout settings + driver payouts (PawaPay)
-- Adds payout destination fields on drivers and a driver_payouts table.

ALTER TABLE drivers ADD COLUMN IF NOT EXISTS market TEXT NOT NULL DEFAULT 'CI';
ALTER TABLE drivers ADD COLUMN IF NOT EXISTS payout_method TEXT CHECK (payout_method IN ('mobile_money'));
ALTER TABLE drivers ADD COLUMN IF NOT EXISTS payout_phone TEXT;
ALTER TABLE drivers ADD COLUMN IF NOT EXISTS payout_provider TEXT;
ALTER TABLE drivers ADD COLUMN IF NOT EXISTS payout_holder_name TEXT;
ALTER TABLE drivers ADD COLUMN IF NOT EXISTS payout_verified_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS driver_payouts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference TEXT UNIQUE NOT NULL,
  driver_id TEXT NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
  market TEXT NOT NULL,
  gross_amount BIGINT NOT NULL CHECK (gross_amount >= 0),
  net_amount BIGINT NOT NULL CHECK (net_amount >= 0),
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  provider_transfer_id TEXT,
  destination_type TEXT NOT NULL DEFAULT 'mobile_money' CHECK (destination_type IN ('mobile_money')),
  destination_phone TEXT,
  destination_provider TEXT,
  destination_holder_name TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'processing', 'paid', 'failed', 'canceled')),
  failure_code TEXT,
  failure_message TEXT,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  scheduled_for TIMESTAMPTZ NOT NULL DEFAULT now(),
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_driver_payouts_active
  ON driver_payouts (driver_id)
  WHERE status IN ('scheduled', 'processing');

CREATE INDEX IF NOT EXISTS idx_driver_payouts_driver ON driver_payouts (driver_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_driver_payouts_status ON driver_payouts (status, scheduled_for);
