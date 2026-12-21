-- ============================================================
-- P0.1 — Remboursement taxi générique
-- ============================================================
-- Objectif : pouvoir rembourser un paiement `purpose = 'taxi'` sans dépendre
-- d'une réservation chambre. On rattache les paiements et les remboursements
-- à la mission, et on porte l'état de remboursement de la mission.
--
-- On ajoute aussi `driver_credited_at` pour rendre le crédit chauffeur
-- idempotent (notamment quand un paiement tardif arrive sur une mission déjà
-- terminée).

-- 1. Liens mission
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS mission_id TEXT REFERENCES public.missions(id) ON DELETE SET NULL;

ALTER TABLE public.payment_refunds
  ADD COLUMN IF NOT EXISTS mission_id TEXT REFERENCES public.missions(id) ON DELETE SET NULL;

ALTER TABLE public.missions
  ADD COLUMN IF NOT EXISTS refund_status TEXT,
  ADD COLUMN IF NOT EXISTS refunded_amount BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS driver_credited_at TIMESTAMPTZ;

-- 2. Backfill des paiements taxi existants depuis metadata.mission_id
UPDATE public.payments p
   SET mission_id = NULLIF(p.metadata->>'mission_id', '')
 WHERE p.purpose = 'taxi'
   AND p.mission_id IS NULL
   AND NULLIF(p.metadata->>'mission_id', '') IS NOT NULL
   AND EXISTS (
     SELECT 1 FROM public.missions m WHERE m.id = NULLIF(p.metadata->>'mission_id', '')
   );

UPDATE public.payment_refunds r
   SET mission_id = p.mission_id
  FROM public.payments p
 WHERE r.payment_id = p.id
   AND r.mission_id IS NULL
   AND p.mission_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_payments_mission ON public.payments(mission_id);
CREATE INDEX IF NOT EXISTS idx_payment_refunds_mission ON public.payment_refunds(mission_id);

-- 3. RPC remboursement : rattacher au mission_id et mettre à jour la mission
CREATE OR REPLACE FUNCTION public.payment_request_refund(
  p_payment_id UUID,
  p_amount BIGINT,
  p_reason TEXT,
  p_requested_by TEXT,
  p_reason_details TEXT DEFAULT NULL,
  p_policy_snapshot JSONB DEFAULT '{}'::jsonb,
  p_platform_fee BIGINT DEFAULT 0,
  p_gerant_fee BIGINT DEFAULT 0
)
RETURNS TABLE (
  refund_id UUID,
  already_refunded BIGINT,
  remaining BIGINT
)
LANGUAGE plpgsql
AS $$
DECLARE
  v public.payments%ROWTYPE;
  v_refunded BIGINT;
  v_id UUID;
  v_platform_fee BIGINT;
  v_gerant_fee BIGINT;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'REFUND_INVALID_AMOUNT';
  END IF;

  v_platform_fee := GREATEST(COALESCE(p_platform_fee, 0), 0);
  v_gerant_fee := GREATEST(COALESCE(p_gerant_fee, 0), 0);

  SELECT * INTO v FROM public.payments WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PAYMENT_NOT_FOUND';
  END IF;
  IF v.status <> 'succeeded' THEN
    RAISE EXCEPTION 'PAYMENT_NOT_REFUNDABLE';
  END IF;

  -- Les retenues déjà appliquées comptent comme remboursées : sinon un second
  -- appel pourrait les reverser au client (anti-duplication).
  SELECT
      COALESCE(SUM(r.amount), 0)
      + COALESCE(SUM(COALESCE((r.policy_snapshot ->> 'platform_fee')::BIGINT, 0)), 0)
      + COALESCE(SUM(COALESCE((r.policy_snapshot ->> 'gerant_fee')::BIGINT, 0)), 0)
    INTO v_refunded
    FROM public.payment_refunds r
   WHERE r.payment_id = p_payment_id
     AND r.status IN ('requested', 'processing', 'succeeded', 'manual_required');

  IF v_refunded + p_amount + v_platform_fee + v_gerant_fee > v.amount THEN
    RAISE EXCEPTION 'REFUND_EXCEEDS_PAYMENT';
  END IF;

  INSERT INTO public.payment_refunds (
    payment_id, reservation_id, mission_id, amount, currency, amount_xof,
    reason, reason_details, requested_by, policy_snapshot
  ) VALUES (
    v.id, v.reservation_id, v.mission_id, p_amount, v.currency,
    ROUND(p_amount / NULLIF(v.fx_rate, 0))::BIGINT,
    p_reason, p_reason_details, p_requested_by,
    COALESCE(p_policy_snapshot, '{}'::jsonb)
      || CASE WHEN v_platform_fee > 0 THEN jsonb_build_object('platform_fee', v_platform_fee) ELSE '{}'::jsonb END
      || CASE WHEN v_gerant_fee > 0 THEN jsonb_build_object('gerant_fee', v_gerant_fee) ELSE '{}'::jsonb END
  )
  RETURNING id INTO v_id;

  -- La réservation est soldée sur le montant TOTAL (part client + retenues).
  UPDATE public.reservations
     SET refunded_amount = refunded_amount + p_amount + v_platform_fee + v_gerant_fee,
         payment_status = CASE
           WHEN refunded_amount + p_amount + v_platform_fee + v_gerant_fee >= v.amount THEN 'refunded'
           ELSE 'partially_refunded'
         END
   WHERE id = v.reservation_id;

  -- Mission taxi : même logique sur les colonnes dédiées de `missions`.
  IF v.mission_id IS NOT NULL THEN
    UPDATE public.missions m
       SET refunded_amount = m.refunded_amount + p_amount + v_platform_fee + v_gerant_fee,
           refund_status = 'requested',
           refunded_at = COALESCE(m.refunded_at, now()),
           updated_at = now()
     WHERE m.id = v.mission_id;
  END IF;

  RETURN QUERY SELECT v_id, v_refunded, v.amount - v_refunded - p_amount - v_platform_fee - v_gerant_fee;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.payment_request_refund(UUID, BIGINT, TEXT, TEXT, TEXT, JSONB, BIGINT, BIGINT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.payment_request_refund(UUID, BIGINT, TEXT, TEXT, TEXT, JSONB, BIGINT, BIGINT)
  TO service_role;

-- 4. RPC annulation de remboursement : recalculer aussi la mission
CREATE OR REPLACE FUNCTION public.payment_cancel_refund(p_refund_id UUID)
RETURNS TABLE (
  refund_id UUID,
  status TEXT,
  reservation_id TEXT,
  refunded_amount BIGINT
)
LANGUAGE plpgsql
AS $$
DECLARE
  v public.payment_refunds%ROWTYPE;
  v_total BIGINT := 0;
  v_payment_amount BIGINT;
BEGIN
  SELECT * INTO v FROM public.payment_refunds WHERE id = p_refund_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'REFUND_NOT_FOUND';
  END IF;

  -- Un remboursement déjà abouti ne se « dé-rembourse » pas ici : seul un
  -- webhook `refund.failed` postérieur, traité manuellement, le ferait.
  IF v.status = 'succeeded' THEN
    RAISE EXCEPTION 'REFUND_ALREADY_COMPLETED';
  END IF;

  UPDATE public.payment_refunds
     SET status = 'failed',
         completed_at = COALESCE(completed_at, now()),
         updated_at = now()
   WHERE id = v.id;

  IF v.reservation_id IS NOT NULL THEN
    SELECT COALESCE(SUM(r.amount), 0) INTO v_total
      FROM public.payment_refunds r
     WHERE r.payment_id = v.payment_id
       AND r.id <> v.id
       AND r.status IN ('requested', 'processing', 'succeeded', 'manual_required');

    SELECT p.amount INTO v_payment_amount
      FROM public.payments p
     WHERE p.id = v.payment_id;

    UPDATE public.reservations r
       SET refunded_amount = v_total,
           payment_status = CASE
             WHEN v_total <= 0 THEN 'paid'
             WHEN v_total >= v_payment_amount THEN 'refunded'
             ELSE 'partially_refunded'
           END
     WHERE r.id = v.reservation_id;
  END IF;

  IF v.mission_id IS NOT NULL THEN
    SELECT COALESCE(SUM(
             r.amount
             + COALESCE((r.policy_snapshot ->> 'platform_fee')::BIGINT, 0)
             + COALESCE((r.policy_snapshot ->> 'gerant_fee')::BIGINT, 0)
           ), 0) INTO v_total
      FROM public.payment_refunds r
     WHERE r.payment_id = v.payment_id
       AND r.id <> v.id
       AND r.status IN ('requested', 'processing', 'succeeded', 'manual_required');

    SELECT p.amount INTO v_payment_amount
      FROM public.payments p
     WHERE p.id = v.payment_id;

    UPDATE public.missions m
       SET refunded_amount = v_total,
           refund_status = CASE
             WHEN v_total <= 0 THEN 'failed'
             WHEN v_total >= v_payment_amount THEN 'succeeded'
             ELSE 'processing'
           END,
           updated_at = now()
     WHERE m.id = v.mission_id;
  END IF;

  RETURN QUERY SELECT v.id, 'failed'::TEXT, v.reservation_id, v_total;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.payment_cancel_refund(UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.payment_cancel_refund(UUID)
  TO service_role;

NOTIFY pgrst, 'reload schema';
