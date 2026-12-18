-- Garantie DB : un seul gérant principal à la fois.
--
-- L'application désigne via `PATCH /admin/gerants/:id/principal`, mais la
-- contrainte doit retenir côté base pour être infaillible (double désignation,
-- appel concurrent, etc.). Une index partielle unique sur les lignes
-- `is_principal = true` permet exactement un seul enregistrement à avoir ce flag.

CREATE UNIQUE INDEX IF NOT EXISTS idx_gerants_single_principal
  ON public.gerants (id)
  WHERE is_principal;

COMMENT ON INDEX public.idx_gerants_single_principal IS
  'Un seul gérant peut porter is_principal = true (gérant principal).';
