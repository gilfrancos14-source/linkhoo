-- Backfill legacy cancelled missions missing cancelled_reason.
-- Safe/idempotent: only fills NULL/empty reasons on cancelled missions.

BEGIN;

-- Dispatch timeout / expired pending missions.
UPDATE missions
SET cancelled_reason = 'expired',
    updated_at = now()
WHERE status = 'cancelled'
  AND (cancelled_reason IS NULL OR btrim(cancelled_reason) = '')
  AND expired_at IS NOT NULL;

-- Unpaid accepted missions cancelled after pricing (payment-timeout shape).
UPDATE missions
SET cancelled_reason = 'payment_timeout',
    updated_at = now()
WHERE status = 'cancelled'
  AND (cancelled_reason IS NULL OR btrim(cancelled_reason) = '')
  AND is_paid IS NOT TRUE
  AND price_finalized_at IS NOT NULL
  AND cancelled_at IS NOT NULL;

-- Remaining legacy cancelled rows: explicit unknown reason (better than NULL for UI/audit).
UPDATE missions
SET cancelled_reason = 'cancelled_unknown',
    updated_at = now()
WHERE status = 'cancelled'
  AND (cancelled_reason IS NULL OR btrim(cancelled_reason) = '');

COMMIT;
