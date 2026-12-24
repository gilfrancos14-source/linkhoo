-- Mode de réservation d'une course : avec séjour ('with_reservation')
-- ou course indépendante sans réservation de logement ('standalone').
-- Les missions existantes sont rattachées à un séjour par défaut.

ALTER TABLE public.missions
  ADD COLUMN IF NOT EXISTS mode VARCHAR(20) NOT NULL DEFAULT 'with_reservation';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'missions_mode_check'
  ) THEN
    ALTER TABLE public.missions
      ADD CONSTRAINT missions_mode_check
      CHECK (mode IN ('standalone', 'with_reservation'));
  END IF;
END $$;
