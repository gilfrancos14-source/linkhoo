-- Paiement en ligne d'une course de taxi via pawaPay (purpose `taxi`).
-- Élargissement du domaine : les courses taxi sont des paiements clients
-- distincts des séjours (reservation) et des abonnements (premium/boost).

ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_purpose_check;
ALTER TABLE payments ADD CONSTRAINT payments_purpose_check
  CHECK (purpose IN ('premium', 'boost', 'verification', 'booking', 'taxi'));

-- Référence externe du paiement pawaPay rattache à la mission de taxi.
ALTER TABLE missions ADD COLUMN IF NOT EXISTS payment_reference TEXT;
