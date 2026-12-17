-- Véhicule affecté à une mission taxi.
--
-- Permet d'afficher les photos du véhicule réservé dans la vue "détails" de la
-- modale taxi (ouverte depuis "Mes séjours") sans deviner le véhicule à partir
-- du chauffeur.
ALTER TABLE missions ADD COLUMN IF NOT EXISTS vehicle_id TEXT REFERENCES vehicles(id) ON DELETE SET NULL;

COMMENT ON COLUMN missions.vehicle_id IS
  'Véhicule choisi au moment de la réservation ; NULL = mission ancienne (véhicule déduit du chauffeur)';

CREATE INDEX IF NOT EXISTS idx_missions_vehicle
  ON missions (vehicle_id)
  WHERE vehicle_id IS NOT NULL;
