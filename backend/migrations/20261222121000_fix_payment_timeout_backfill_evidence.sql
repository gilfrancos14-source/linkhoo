-- Correctif evidence-based du backfill payment_timeout.
-- Ne conserve payment_timeout que si une preuve existe (event/meta dispatch).
-- Sinon reclasse en cancelled_unknown.
-- Preview manuelle recommandée avant application:
-- SELECT id, cancelled_at, is_paid, price_finalized_at
-- FROM missions m
-- WHERE status='cancelled' AND cancelled_reason='payment_timeout'
--   AND NOT EXISTS (
--     SELECT 1 FROM mission_dispatch_events e
--     WHERE e.mission_id = m.id
--       AND (
--         COALESCE(e.reason,'') ILIKE '%payment_timeout%'
--         OR COALESCE(e.event_type,'') ILIKE '%payment_timeout%'
--         OR COALESCE(e.meta::text,'') ILIKE '%payment_timeout%'
--       )
--   );

BEGIN;

UPDATE missions m
SET cancelled_reason = 'cancelled_unknown',
    updated_at = now()
WHERE m.status = 'cancelled'
  AND m.cancelled_reason = 'payment_timeout'
  AND NOT EXISTS (
    SELECT 1 FROM mission_dispatch_events e
    WHERE e.mission_id = m.id
      AND (
        COALESCE(e.reason,'') ILIKE '%payment_timeout%'
        OR COALESCE(e.event_type,'') ILIKE '%payment_timeout%'
        OR COALESCE(e.meta::text,'') ILIKE '%payment_timeout%'
      )
  );

COMMIT;
