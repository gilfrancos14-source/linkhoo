-- Migration : support de CinetPay comme prestataire de paiement.
--
-- 1. `payments.provider` doit accepter 'cinetpay' (la contrainte de 0035 ne
--    liste que hub2/fedapay/pawapay).
-- 2. `payment_events.provider` avait une contrainte inline (0030) limitée à
--    hub2/fedapay : on l'étend aux prestataires réellement utilisés.
-- 3. Colonnes CinetPay en TEXT : le payment_token CinetPay n'est pas un UUID
--    (ne jamais le stocker dans `pawapay_checkout_id` typé UUID).

ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_provider_check;
ALTER TABLE payments
  ADD CONSTRAINT payments_provider_check CHECK (provider IN ('hub2', 'fedapay', 'pawapay', 'cinetpay'));

ALTER TABLE payment_events DROP CONSTRAINT IF EXISTS payment_events_provider_check;
ALTER TABLE payment_events
  ADD CONSTRAINT payment_events_provider_check CHECK (provider IN ('hub2', 'fedapay', 'pawapay', 'cinetpay'));

ALTER TABLE payments ADD COLUMN IF NOT EXISTS cinetpay_payment_token TEXT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS cinetpay_status TEXT;

CREATE INDEX IF NOT EXISTS idx_payments_cinetpay_payment_token ON payments(cinetpay_payment_token);
