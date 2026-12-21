-- P1.1 : anti double-booking chauffeur.
-- Accélère la vérification "ce chauffeur a-t-il déjà une mission active ?"
-- faite à la création de mission (verrou + SELECT ... LIMIT 1).

CREATE INDEX IF NOT EXISTS idx_missions_driver_active
  ON public.missions (driver_id, status)
  WHERE status IN ('pending', 'accepted', 'in_progress');
