-- Tarif taxi par marché (configurable par l'administrateur).
CREATE TABLE IF NOT EXISTS taxi_market_settings (
  market text PRIMARY KEY,
  price_per_km numeric NOT NULL CHECK (price_per_km > 0),
  currency text NOT NULL DEFAULT 'XOF',
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NULL
);

-- Valeurs initiales (alignées sur le défaut historique 500 XOF/km).
INSERT INTO taxi_market_settings (market, price_per_km, currency)
VALUES
  ('CI', 500, 'XOF'),
  ('BJ', 500, 'XOF'),
  ('SN', 500, 'XOF'),
  ('TG', 500, 'XOF'),
  ('CM', 500, 'XOF'),
  ('BF', 500, 'XOF'),
  ('CG', 500, 'XOF'),
  ('GA', 500, 'XOF'),
  ('GN', 500, 'XOF'),
  ('ML', 500, 'XOF'),
  ('NE', 500, 'XOF'),
  ('CD', 500, 'XOF')
ON CONFLICT (market) DO NOTHING;
