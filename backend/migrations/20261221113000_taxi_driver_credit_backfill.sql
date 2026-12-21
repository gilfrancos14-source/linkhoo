-- P1.4 : backfill contrôle du crédit chauffeur.
-- Cas cible : mission terminée + payée mais jamais créditée (driver_credited_at NULL).
-- On crédite UNE seule fois le net chauffeur (commission plateforme 15%, arrondi au franc).
-- Les missions déjà créditées (driver_credited_at non NULL) ne sont pas touchées.

WITH to_credit AS (
  UPDATE public.missions
     SET driver_credited_at = now(),
         updated_at = now()
   WHERE status = 'completed'
     AND is_paid IS TRUE
     AND driver_credited_at IS NULL
   RETURNING driver_id, price
), totals AS (
  SELECT
    driver_id,
    SUM(
      GREATEST(
        0,
        (GREATEST(0, TRUNC(COALESCE(price, 0)))::bigint)
        - LEAST(
          GREATEST(0, TRUNC(COALESCE(price, 0)))::bigint,
          ROUND(GREATEST(0, TRUNC(COALESCE(price, 0)))::numeric * 15 / 100)::bigint
        )
      )
    )::bigint AS earned
  FROM to_credit
  WHERE driver_id IS NOT NULL
  GROUP BY driver_id
)
UPDATE public.drivers d
   SET balance = COALESCE(d.balance, 0) + totals.earned,
       updated_at = now()
  FROM totals
 WHERE d.id = totals.driver_id
   AND totals.earned > 0;
