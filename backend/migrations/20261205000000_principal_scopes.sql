-- Étend le modèle "gérant principal" en 3 niveaux :
--   - none   : gérant standard (un seul marché, pas de partenaires)
--   - market : gérant principal limité à son propre marché (fonctionnalités principal)
--   - global : gérant principal tous marchés (comportement historique)
--
-- Règles :
--   - au plus 1 principal global
--   - au plus 1 principal de marché par marché

ALTER TABLE public.gerants
  ADD COLUMN IF NOT EXISTS principal_scope TEXT NOT NULL DEFAULT 'none';

-- Backfill depuis l'ancien booléen.
UPDATE public.gerants
SET principal_scope = CASE WHEN is_principal THEN 'global' ELSE 'none' END
WHERE principal_scope = 'none';

-- Contrainte de valeur.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'gerants_principal_scope_check'
  ) THEN
    ALTER TABLE public.gerants
      ADD CONSTRAINT gerants_principal_scope_check
      CHECK (principal_scope IN ('none', 'market', 'global'));
  END IF;
END $$;

-- Cohérence: is_principal reste le booléen de compatibilité (= tout principal).
UPDATE public.gerants
SET is_principal = (principal_scope <> 'none');

-- Ancien index "un seul principal total" -> remplacé.
DROP INDEX IF EXISTS public.idx_gerants_single_principal;

-- Un seul principal global.
CREATE UNIQUE INDEX IF NOT EXISTS idx_gerants_single_global_principal
  ON public.gerants ((principal_scope))
  WHERE principal_scope = 'global';

-- Un seul principal par marché.
CREATE UNIQUE INDEX IF NOT EXISTS idx_gerants_single_market_principal
  ON public.gerants (market)
  WHERE principal_scope = 'market';

COMMENT ON COLUMN public.gerants.principal_scope IS
  'Portée du rôle principal: none (standard), market (principal limité à son marché), global (principal tous marchés).';
COMMENT ON COLUMN public.gerants.is_principal IS
  'Compatibilité: true pour tout gérant principal (market ou global).';
