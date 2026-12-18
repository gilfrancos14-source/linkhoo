-- Lien entre une mission taxi et la réservation de séjour concernée.
--
-- Une course peut être réservée depuis la fiche d'un séjour ("Mes séjours").
-- Le lien permet d'afficher l'état de la course (bandeau "Taxi réservé") directement
-- sur la bonne carte de séjour et de rouvrir le suivi depuis celle-ci.
ALTER TABLE missions ADD COLUMN IF NOT EXISTS reservation_id TEXT;

COMMENT ON COLUMN missions.reservation_id IS
  'Réservation de séjour (reservations.id) pour laquelle la course a été réservée ; NULL = course hors séjour';

CREATE INDEX IF NOT EXISTS idx_missions_reservation
  ON missions (reservation_id)
  WHERE reservation_id IS NOT NULL;
