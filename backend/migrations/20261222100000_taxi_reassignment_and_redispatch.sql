-- Réassignation taxi fiable : notifications client durables + boucle de relance.
--
-- 1. `missions.redispatch_attempted_at` : marque la dernière tentative de la
--    boucle de relance des missions `pending` sans chauffeur. Sert de cooldown
--    entre deux tentatives sans décaler l'échéance d'expiration (`dispatched_at`).
-- 2. Nouveaux types de notifications client persistées :
--    - `taxi_reassigned` : un nouveau chauffeur a été assigné (nom + véhicule) ;
--    - `taxi_no_driver` : le chauffeur a refusé/annulé, recherche en cours.
-- 3. Index partiel pour la sélection des missions à relancer.
--
-- Idempotent : colonne/index avec IF NOT EXISTS, contrainte recréée (DROP/ADD).

ALTER TABLE public.missions
  ADD COLUMN IF NOT EXISTS redispatch_attempted_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_missions_redispatch_pending
  ON public.missions (created_at)
  WHERE status = 'pending' AND driver_id IS NULL;

ALTER TABLE public.client_notifications
  DROP CONSTRAINT IF EXISTS client_notifications_type_check;

ALTER TABLE public.client_notifications
  ADD CONSTRAINT client_notifications_type_check
  CHECK (type IN (
    'reservation_confirmed',
    'reservation_rejected',
    'reservation_cancelled',
    'reservation_no_show',
    'payment_succeeded',
    'payment_failed',
    'payment_refunded',
    'new_message',
    'taxi_accepted',
    'taxi_reassigned',
    'taxi_no_driver'
  ));
