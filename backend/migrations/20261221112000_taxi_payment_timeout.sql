-- P1.3 : timeout de paiement des missions taxi acceptées.
-- Une mission acceptée mais non payée est annulée après payment_timeout_minutes.

ALTER TABLE public.taxi_market_settings
  ADD COLUMN IF NOT EXISTS payment_timeout_minutes INTEGER NOT NULL DEFAULT 15;
