-- Tarification taxi basée sur la distance :
-- approche (chauffeur → client) + trajet (client → destination).
ALTER TABLE missions ADD COLUMN IF NOT EXISTS approach_distance_m INTEGER;
ALTER TABLE missions ADD COLUMN IF NOT EXISTS trip_distance_m INTEGER;
ALTER TABLE missions ADD COLUMN IF NOT EXISTS total_distance_m INTEGER;
ALTER TABLE missions ADD COLUMN IF NOT EXISTS pricing_source TEXT;
ALTER TABLE missions ADD COLUMN IF NOT EXISTS fare_breakdown JSONB;

COMMENT ON COLUMN missions.approach_distance_m IS 'Distance routière chauffeur → prise en charge du client (mètres)';
COMMENT ON COLUMN missions.trip_distance_m IS 'Distance routière prise en charge → destination (mètres)';
COMMENT ON COLUMN missions.total_distance_m IS 'Distance facturable totale (trajet + approche × facteur) (mètres)';
COMMENT ON COLUMN missions.pricing_source IS 'Source du calcul tarifaire : osrm | fallback | mixed';
COMMENT ON COLUMN missions.fare_breakdown IS 'Détail du devis taxi calculé (base, prix/km, distances, durées, prix)';
