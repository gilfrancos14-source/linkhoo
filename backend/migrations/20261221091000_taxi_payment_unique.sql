-- Migration : index unique partiel pour les checkouts taxi ouverts
--
-- Contexte :
--   L'index `payments_one_open_per_target` cible les réservations et les
--   comptes gérants (`COALESCE(reservation_id, gerant_clerk_user_id)`) ; pour
--   une course taxi, ces deux colonnes sont NULL. PostgreSQL considérant les
--   NULL comme distincts dans un index unique, deux checkouts ouverts pour la
--   même mission pouvaient coexister (double débit possible).
--
--   `payments.mission_id` existe depuis la migration `20261221090000_taxi_refunds.sql`.
--
-- Correction :
--   - nettoyer les liens taxi déjà expirés ;
--   - dédupliquer d'éventuels checkouts concurrents déjà ouverts ;
--   - créer un index unique partiel sur (mission_id, amount_xof) pour les
--     paiements taxi ouverts et datés (comme pour les réservations).

BEGIN;

-- Étape 1 : nettoyer les liens taxi ouverts déjà expirés.
UPDATE public.payments
SET status = 'expired',
    updated_at = now()
WHERE purpose = 'taxi'
  AND mission_id IS NOT NULL
  AND status IN ('created', 'pending', 'requires_action')
  AND expires_at IS NOT NULL
  AND expires_at < now();

-- Étape 2 : dédupliquer d'éventuels checkouts taxi ouverts concurrents.
WITH ranked AS (
  SELECT id,
         ROW_NUMBER() OVER (
           PARTITION BY mission_id, amount_xof
           ORDER BY created_at DESC, id DESC
         ) AS rn
  FROM public.payments
  WHERE purpose = 'taxi'
    AND mission_id IS NOT NULL
    AND status IN ('created', 'pending', 'requires_action')
    AND expires_at IS NOT NULL
    AND expires_at > now()
)
UPDATE public.payments p
SET status = 'canceled',
    updated_at = now(),
    failure_code = 'pre_migration_dedupe',
    failure_message = 'Doublon annulé avant création de l''index unique taxi'
FROM ranked
WHERE p.id = ranked.id
  AND ranked.rn > 1;

-- Étape 3 : créer l'index unique partiel taxi.
CREATE UNIQUE INDEX IF NOT EXISTS payments_one_open_taxi_mission
  ON public.payments (mission_id, amount_xof)
  WHERE purpose = 'taxi'
    AND status IN ('created', 'pending', 'requires_action')
    AND expires_at IS NOT NULL
    AND mission_id IS NOT NULL;

-- Étape 4 : vérifier.
DO $$
DECLARE
  v_count INTEGER;
BEGIN
  SELECT COUNT(*) INTO v_count
  FROM pg_indexes
  WHERE schemaname = 'public'
    AND tablename = 'payments'
    AND indexname = 'payments_one_open_taxi_mission';

  IF v_count = 0 THEN
    RAISE EXCEPTION 'Index payments_one_open_taxi_mission absent après migration';
  END IF;

  RAISE NOTICE 'Migration OK — index payments_one_open_taxi_mission créé';
END $$;

COMMIT;
