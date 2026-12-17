-- Notification client : course taxi acceptée par le chauffeur.
--
-- Quand le chauffeur accepte, le prix devient définitif et le client doit
-- régler la course. L'événement est notifié sur les canaux habituels :
-- push (device_token), temps réel WS (`mission_accepted`) et surtout la table
-- `client_notifications` (cloche + bannière de l'espace client), qui persiste
-- l'information même si le client n'était pas connecté.
--
-- Idempotent : la contrainte est recréée, pas modifiée in place.

ALTER TABLE public.client_notifications
  DROP CONSTRAINT IF EXISTS client_notifications_type_check;

ALTER TABLE public.client_notifications
  ADD CONSTRAINT client_notifications_type_check
  CHECK (type IN (
    'reservation_confirmed',
    'reservation_rejected',
    'reservation_cancelled',
    'payment_succeeded',
    'payment_failed',
    'payment_refunded',
    'new_message',
    'taxi_accepted'
  ));
