-- Migration : reprise automatique des remboursements échoués (P0.5)
--
-- Colonnes de suivi des tentatives :
--   - `attempts` : nombre de reprises déjà effectuées par le job ;
--   - `next_retry_at` : prochaine échéance (backoff 10 min, 30 min, 2 h, 6 h).
--
-- Index partiel pour ne scanner que les remboursements éligibles.

ALTER TABLE public.payment_refunds
  ADD COLUMN IF NOT EXISTS attempts SMALLINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS next_retry_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_payment_refunds_retry
  ON public.payment_refunds (next_retry_at)
  WHERE status IN ('failed', 'manual_required');
