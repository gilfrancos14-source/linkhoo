-- Résultat de la vérification multi-signaux du pays au bootstrap gérant.
ALTER TABLE public.gerants
  ADD COLUMN IF NOT EXISTS geo_status TEXT NOT NULL DEFAULT 'review',
  ADD COLUMN IF NOT EXISTS geo_confidence TEXT NOT NULL DEFAULT 'low',
  ADD COLUMN IF NOT EXISTS geo_reasons TEXT[] NOT NULL DEFAULT '{}';

ALTER TABLE public.gerants DROP CONSTRAINT IF EXISTS gerants_geo_status_check;
ALTER TABLE public.gerants ADD CONSTRAINT gerants_geo_status_check
  CHECK (geo_status IN ('ok', 'review', 'blocked')) NOT VALID;
ALTER TABLE public.gerants VALIDATE CONSTRAINT gerants_geo_status_check;

ALTER TABLE public.gerants DROP CONSTRAINT IF EXISTS gerants_geo_confidence_check;
ALTER TABLE public.gerants ADD CONSTRAINT gerants_geo_confidence_check
  CHECK (geo_confidence IN ('high', 'medium', 'low')) NOT VALID;
ALTER TABLE public.gerants VALIDATE CONSTRAINT gerants_geo_confidence_check;
