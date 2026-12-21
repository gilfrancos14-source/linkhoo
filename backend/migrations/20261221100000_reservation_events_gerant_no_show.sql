-- P1.9 : annulation gérant + no-show client.
--
-- 1. Journal `reservation_events` : trace les décisions structurantes des
--    réservations (annulation gérant, no-show...) qui ne doivent pas vivre
--    uniquement dans les logs applicatifs. Les événements `gerant_cancellation`
--    serviront de base au compteur de pénalités gérant (score futur).
-- 2. Type de notification client `reservation_no_show` (cloche + e-mail).
--
-- Idempotente : la table et les index sont créés avec IF NOT EXISTS, la
-- contrainte de type est recréée (DROP puis ADD).

CREATE TABLE IF NOT EXISTS public.reservation_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reservation_id TEXT NOT NULL REFERENCES public.reservations(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  actor TEXT NULL,
  meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_reservation_events_reservation
  ON public.reservation_events (reservation_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_reservation_events_type
  ON public.reservation_events (event_type, created_at DESC);

ALTER TABLE public.reservation_events ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.client_notifications
  DROP CONSTRAINT IF EXISTS client_notifications_type_check;

ALTER TABLE public.client_notifications
  ADD CONSTRAINT client_notifications_type_check
  CHECK (type IN (
    'reservation_confirmed',
    'reservation_rejected',
    'reservation_cancelled',
    'reservation_no_show',
    'payment_succeeded',
    'payment_failed',
    'payment_refunded',
    'new_message',
    'taxi_accepted'
  ));

NOTIFY pgrst, 'reload schema';
