import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@clerk/clerk-react';
import { setAuthTokenGetter } from '../lib/api';
import { Bell, CircleCheck, CircleX, MessageCircle } from 'lucide-react';
import {
  getClientNotifications,
  markClientNotificationAsRead,
  type ClientNotification,
} from '../lib/notifications';

const POLL_INTERVAL_MS = 30_000;

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const min = Math.floor(diff / 60000);
  if (min < 1) return "À l'instant";
  if (min < 60) return `Il y a ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `Il y a ${h} h`;
  const d = Math.floor(h / 24);
  return `Il y a ${d} j`;
}

const TITLES: Record<ClientNotification['type'], string> = {
  reservation_confirmed: 'Réservation confirmée',
  reservation_rejected: 'Réservation refusée',
  reservation_cancelled: 'Réservation annulée',
  reservation_no_show: 'Réservation no-show',
  payment_succeeded: 'Paiement confirmé',
  payment_failed: 'Paiement non abouti',
  payment_refunded: 'Remboursement effectué',
  new_message: 'Nouveau message',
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

function NotificationIcon({ type }: { type: ClientNotification['type'] }) {
  if (tone(type) === 'success') return <CircleCheck size={18} strokeWidth={2} aria-hidden="true" />;
  if (tone(type) === 'error') return <CircleX size={18} strokeWidth={2} aria-hidden="true" />;
  return <MessageCircle size={18} strokeWidth={2} aria-hidden="true" />;
}

/** Cloche de notifications du header de l'espace client. */
export default function ClientNotificationBell() {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;

  const [notifications, setNotifications] = useState<ClientNotification[]>([]);
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  const enabled = isLoaded && isSignedIn;

  const load = useCallback(async () => {
    setAuthTokenGetter(() => getTokenRef.current());
    try {
      setNotifications(await getClientNotifications());
    } catch {
      // silencieux : le polling réessaiera
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      setNotifications([]);
      return;
    }
    void load();
    const id = setInterval(() => void load(), POLL_INTERVAL_MS);
    return () => clearInterval(id);
  }, [enabled, load]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const unread = notifications.filter((n) => !n.read).length;

  const handleRead = async (notification: ClientNotification) => {
    if (notification.read) return;
    try {
      await markClientNotificationAsRead(notification.id);
    } catch {
      // on met à jour localement même si l'API échoue
    }
    setNotifications((prev) =>
      prev.map((n) => (n.id === notification.id ? { ...n, read: true } : n)),
    );
  };

  const handleMarkAllRead = async () => {
    const unreadNotifications = notifications.filter((n) => !n.read);
    await Promise.all(
      unreadNotifications.map((n) =>
        markClientNotificationAsRead(n.id).catch(() => {}),
      ),
    );
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  };

  if (!enabled) return null;

  return (
    <div className="notif-wrapper" ref={wrapperRef}>
      <button
        type="button"
        className="topbar__icon-btn"
        aria-label="Notifications"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <Bell size={19} strokeWidth={1.8} aria-hidden="true" />
        {unread > 0 && (
          <span className="topbar__badge">{unread > 99 ? '99+' : unread}</span>
        )}
      </button>

      {open && (
        <div className="notif-dropdown">
          <div className="notif-dropdown__head">
            <span>Notifications</span>
            {unread > 0 && (
              <button
                type="button"
                className="notif-dropdown__mark"
                onClick={() => void handleMarkAllRead()}
              >
                Tout marquer lu
              </button>
            )}
          </div>
          <div className="notif-dropdown__list">
            {notifications.length === 0 ? (
              <p className="notif-dropdown__empty">Aucune notification</p>
            ) : (
              notifications.map((n) => (
                <div
                  key={n.id}
                  className={`notif-item${n.read ? '' : ' notif-item--unread'}`}
                >
                  <button
                    type="button"
                    className="notif-item__main"
                    onClick={() => void handleRead(n)}
                  >
                    <div className={`notif-item__icon notif-item__icon--${tone(n.type)}`}>
                      <NotificationIcon type={n.type} />
                    </div>
                    <div className="notif-item__body">
                      <p className="notif-item__text">
                        <strong>{TITLES[n.type]}</strong>
                        {n.roomTitle ? <> — {n.roomTitle}</> : null}
                      </p>
                      <span className="notif-item__dates">{n.message}</span>
                      <span className="notif-item__time">{timeAgo(n.date)}</span>
                    </div>
                    {!n.read && <span className="notif-item__dot" />}
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
