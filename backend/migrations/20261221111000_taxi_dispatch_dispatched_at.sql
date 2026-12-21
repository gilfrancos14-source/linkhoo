-- P1.2 : dispatch taxi traçable.
-- dispatched_at marque le dernier envoi/réassignation au chauffeur.
-- L'expiration des missions pending se base sur dispatched_at (fallback created_at).

ALTER TABLE public.missions
  ADD COLUMN IF NOT EXISTS dispatched_at TIMESTAMPTZ;

UPDATE public.missions
   SET dispatched_at = COALESCE(dispatched_at, created_at, now())
 WHERE dispatched_at IS NULL;

ALTER TABLE public.missions
  ALTER COLUMN dispatched_at SET DEFAULT now();
