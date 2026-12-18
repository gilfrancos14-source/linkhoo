-- CinetPay: taux FX manquants + activation politiques paiement en ligne.
-- Les taux sont indicatifs (seed) : mettre à jour avant mise en production.

INSERT INTO public.fx_rates (base_currency, quote_currency, rate, source, effective_at)
VALUES
  ('XOF', 'CDF', 4.7, 'manual_seed', '2026-01-01T00:00:00Z')
ON CONFLICT (base_currency, quote_currency, effective_at) DO NOTHING;

-- Aligner les politiques sur le routage fournisseur actuel (CinetPay/PawaPay).
UPDATE public.payment_policies
SET online_payment_enabled = true, updated_at = now()
WHERE market IN ('NE', 'CD', 'TG', 'GN', 'ML')
  AND online_payment_enabled = false;
