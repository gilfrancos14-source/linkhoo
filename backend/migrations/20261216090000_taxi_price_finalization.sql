-- Finalisation du prix taxi après acceptation du chauffeur.
--
-- Le prix affiché à la création de la mission est une estimation (position du
-- chauffeur au moment de la recherche). Le prix définitif est calculé à
-- l'acceptation : le chauffeur démarre alors sa course vers le client et sa
-- position réelle sert à facturer l'approche.
--
-- `price_finalized_at` NULL  => prix estimé, en attente du chauffeur
-- `price_finalized_at` rempli => prix définitif, le client peut payer
ALTER TABLE missions ADD COLUMN IF NOT EXISTS price_finalized_at TIMESTAMPTZ;

COMMENT ON COLUMN missions.price_finalized_at IS
  'Date du calcul du prix définitif (acceptation du chauffeur) ; NULL = estimation';

-- Le client doit savoir immédiatement quelles missions attendent son paiement.
CREATE INDEX IF NOT EXISTS idx_missions_client_unpaid
  ON missions (client_id, price_finalized_at)
  WHERE is_paid = false;
