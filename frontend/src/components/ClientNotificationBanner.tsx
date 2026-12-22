import { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '@clerk/clerk-react';
import { setAuthTokenGetter } from '../lib/api';
import { getClientNotifications, markClientNotificationAsRead, type ClientNotification } from '../lib/notifications';
import { CircleCheck, CircleX, MessageCircle } from 'lucide-react';

const clerkKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;
const clerkConfigured = Boolean(clerkKey && clerkKey.startsWith('pk_'));

const POLL_INTERVAL_MS = 30_000;

const TITLES: Record<ClientNotification['type'], string> = {
  reservation_confirmed: 'Réservation confirmée',
  reservation_rejected: 'Réservation non disponible',
  reservation_cancelled: 'Réservation annulée',
  reservation_no_show: 'Réservation no-show',
  payment_succeeded: 'Paiement confirmé',
  payment_failed: 'Paiement non abouti',
  payment_refunded: 'Remboursement effectué',
  new_message: 'Nouveau message de votre hôte',
  taxi_accepted: 'Taxi accepté',
  taxi_reassigned: 'Chauffeur remplacé',
  taxi_no_driver: 'Recherche de chauffeur',
};

function tone(type: ClientNotification['type']): 'success' | 'error' | 'info' {
  if (['reservation_confirmed', 'payment_succeeded', 'payment_refunded'].includes(type)) {
    return 'success';
  }
  if (['reservation_rejected', 'reservation_cancelled', 'reservation_no_show', 'payment_failed'].includes(type)) {
    return 'error';
  }
  return 'info';
}

function BannerIcon({ type }: { type: ClientNotification['type'] }) {
  if (tone(type) === 'success') return <CircleCheck size={20} strokeWidth={2} aria-hidden="true" />;
  if (tone(type) === 'error') return <CircleX size={20} strokeWidth={2} aria-hidden="true" />;
  return <MessageCircle size={20} strokeWidth={2} aria-hidden="true" />;
}

export default function ClientNotificationBanner() {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;
  const [notifications, setNotifications] = useState<ClientNotification[]>([]);
  const [dismissed, setDismissed] = useState<string[]>([]);

  const enabled = clerkConfigured && isLoaded && isSignedIn;

  // `load` reste stable (aucune dépendance) : le jeton est lu via une ref.
  // Sans cela, une identité instable de `getToken` relancerait l'effet à chaque
  // render et `setNotifications(<nouveau tableau>)` provoquerait une boucle de
  // rendu (« Maximum update depth exceeded »). On ne remplace l'état que si la
  // liste des notifications non lues a réellement changé.
  const load = useCallback(async () => {
    setAuthTokenGetter(() => getTokenRef.current());
    try {
      const notifs = await getClientNotifications();
      const unread = notifs.filter((n) => !n.read);
      setNotifications((prev) =>
        prev.length === unread.length && prev.every((p, i) => p.id === unread[i].id)
          ? prev
          : unread,
      );
    } catch {
      // silencieux : le polling réessaiera
    }
  }, []);

  // Chargement puis polling : sans ça, une notification créée après le montage
  // (ex: réservation confirmée pendant la visite) n'apparaît jamais.
  // `dismissed` reste hors dépendances pour ne pas relancer l'appel à la fermeture.
  useEffect(() => {
    if (!enabled) return;
    load();
    const id = setInterval(load, POLL_INTERVAL_MS);
    return () => clearInterval(id);
  }, [enabled, load]);

  const handleDismiss = async (notif: ClientNotification) => {
    try {
      await markClientNotificationAsRead(notif.id);
    } catch {
      // Fermeture locale même si l'API échoue
    }
    setDismissed((prev) => [...prev, notif.id]);
  };

  if (!enabled) return null;

  const visible = notifications.filter((n) => !dismissed.includes(n.id));
  if (visible.length === 0) return null;

  return (
    <div className="client-notif-container">
      {visible.map((n) => (
        <div key={n.id} className={`client-notif client-notif--${tone(n.type)}`}>
          <div className="client-notif__icon">
            <BannerIcon type={n.type} />
          </div>
          <div className="client-notif__body">
            <p className="client-notif__title">{TITLES[n.type]}</p>
            <p className="client-notif__text">{n.message}</p>
          </div>
          <button className="client-notif__close" onClick={() => handleDismiss(n)} aria-label="Fermer">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 6L6 18M6 6l12 12"/>
            </svg>
          </button>
        </div>
      ))}
    </div>
  );
}
