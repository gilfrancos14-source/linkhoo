import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bell,
  CalendarCheck,
  MessageSquare,
  ShieldCheck,
  Wallet,
  XCircle,
} from 'lucide-react';
import {
  getNotifications,
  markAllAsRead,
  markAsRead,
  type Notification,
} from '../../../lib/notifications';

type NotifTone = 'reservation' | 'verification' | 'payout' | 'message' | 'cancel';

const TONE_BY_TYPE: Record<Notification['type'], NotifTone> = {
  reservation: 'reservation',
  reservation_confirmed: 'reservation',
  reservation_rejected: 'cancel',
  reservation_cancelled: 'cancel',
  verification_submitted: 'verification',
  verification_approved: 'verification',
  verification_rejected: 'verification',
  payout_scheduled: 'payout',
  payout_details_required: 'payout',
  payout_details_verified: 'payout',
  payout_paid: 'payout',
  payout_failed: 'payout',
  payout_retry_started: 'payout',
  message_received: 'message',
};

const LABEL_BY_TYPE: Record<Notification['type'], string> = {
  reservation: 'Réservation en attente',
  reservation_confirmed: 'Réservation confirmée',
  reservation_rejected: 'Réservation refusée',
  reservation_cancelled: 'Annulée par le client',
  verification_submitted: 'Vérification du dossier',
  verification_approved: 'Vérification du dossier',
  verification_rejected: 'Vérification du dossier',
  payout_scheduled: 'Reversement',
  payout_details_required: 'Coordonnées de paiement',
  payout_details_verified: 'Coordonnées de paiement',
  payout_paid: 'Reversement versé',
  payout_failed: 'Reversement en échec',
  payout_retry_started: 'Relance du reversement',
  message_received: 'Messagerie',
};

const ICON_BY_TONE = {
  reservation: CalendarCheck,
  verification: ShieldCheck,
  payout: Wallet,
  message: MessageSquare,
  cancel: XCircle,
} as const;

const TONE_CLASSES: Record<NotifTone, string> = {
  reservation:
    'bg-success-container text-on-success-container dark:bg-dark-surface-container-high dark:text-success-container',
  verification:
    'bg-accent-orange-soft text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container',
  payout:
    'bg-midnight-blue-soft text-light-primary dark:bg-dark-surface-container-high dark:text-dark-primary',
  message:
    'bg-accent-orange-soft text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container',
  cancel:
    'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
};

function fallbackText(notif: Notification): string {
  switch (notif.type) {
    case 'reservation':
      return `Demande de réservation pour ${notif.roomTitle ?? ''}`;
    case 'reservation_cancelled':
      return `Réservation annulée pour ${notif.roomTitle ?? ''}`;
    case 'verification_approved':
      return 'Votre vérification a été approuvée';
    case 'verification_rejected':
      return 'Votre vérification a été rejetée';
    case 'verification_submitted':
      return 'Votre demande de vérification a été soumise';
    case 'message_received':
      return 'Nouveau message reçu';
    case 'payout_paid':
      return 'Reversement envoyé';
    case 'payout_failed':
      return 'Votre reversement a échoué';
    default:
      return 'Notification';
  }
}

function notificationText(notif: Notification): string {
  return notif.message?.trim() || fallbackText(notif);
}

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const min = Math.floor(diff / 60_000);
  if (min < 1) return "À l'instant";
  if (min < 60) return `Il y a ${min} min`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `Il y a ${hours} h`;
  const days = Math.floor(hours / 24);
  return `Il y a ${days} j`;
}

function destinationFor(notif: Notification, gerantPath: string): string | null {
  if (notif.type.startsWith('reservation')) return `${gerantPath}/reservations/demandes`;
  if (notif.type.startsWith('verification')) return `${gerantPath}/verification`;
  if (notif.type.startsWith('payout')) return `${gerantPath}/reversements`;
  if (notif.type === 'message_received') return `${gerantPath}/messages/boite-reception`;
  return null;
}

interface GerantNotificationsPanelProps {
  gerantPath: string;
}

/**
 * Cloche de notifications du tableau de bord, dans le style de la maquette.
 * La source de données reste `lib/notifications` (même API que la topbar
 * historique) : aucune logique dupliquée côté backend.
 */
export default function GerantNotificationsPanel({ gerantPath }: GerantNotificationsPanelProps) {
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [unread, setUnread] = useState(0);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  const load = useCallback(async () => {
    try {
      const items = await getNotifications();
      setNotifications(items);
      setUnread(items.filter((item) => !item.read).length);
    } catch {
      // Silencieux : le prochain passage du polling réessaiera.
    }
  }, []);

  useEffect(() => {
    void load();
    const interval = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(interval);
  }, [load]);

  useEffect(() => {
    if (!open) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const handleMarkAllRead = async () => {
    await markAllAsRead();
    // Mise à jour optimiste : le panneau reste réactif même si l'API tarde.
    setNotifications((items) => items.map((item) => ({ ...item, read: true })));
    setUnread(0);
    void load();
  };

  const handleOpenNotification = (notif: Notification) => {
    void markAsRead(notif.id);
    setNotifications((items) =>
      items.map((item) => (item.id === notif.id ? { ...item, read: true } : item)),
    );
    setUnread((count) => Math.max(0, count - 1));
    setOpen(false);
    const destination = destinationFor(notif, gerantPath);
    if (destination) navigate(destination);
  };

  return (
    <div className="relative" ref={wrapperRef}>
      <button
        type="button"
        aria-label="Notifications"
        aria-expanded={open}
        aria-controls="dashboard-notifications"
        onClick={() => setOpen((value) => !value)}
        className="relative inline-flex h-10 w-10 items-center justify-center rounded-full border border-light-outline-variant bg-light-surface-container-lowest text-light-primary transition-colors duration-state-change hover:border-accent-orange hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high"
      >
        <Bell size={20} aria-hidden="true" />
        {unread > 0 && (
          <>
            <span
              className="pointer-events-none absolute right-1.5 top-1.5 inline-block h-2.5 w-2.5 rounded-full bg-accent-orange ring-2 ring-light-surface-container-lowest dark:ring-dark-surface-container-low"
              aria-hidden="true"
            />
            <span className="sr-only">{`${unread} notification${unread > 1 ? 's' : ''} non lue${unread > 1 ? 's' : ''}`}</span>
          </>
        )}
      </button>

      {open && (
        <section
          id="dashboard-notifications"
          aria-label="Notifications reçues"
          className="absolute right-0 z-30 mt-2 w-80 overflow-hidden rounded-xl border border-light-outline-variant bg-light-surface-container-lowest shadow-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low sm:w-96"
        >
          <header className="flex items-center justify-between gap-gutter-sm border-b border-light-outline-variant px-4 py-3 dark:border-dark-outline-variant">
            <div className="flex items-center gap-gutter-xs">
              <h2 className="font-headline text-title-md text-light-primary dark:text-dark-on-surface">
                Notifications
              </h2>
              <span className="inline-flex items-center rounded-full bg-accent-orange-soft px-2 py-0.5 font-label text-label-sm tabular-nums text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container">
                {unread} nouvelle{unread > 1 ? 's' : ''}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void handleMarkAllRead()}
              className="font-label text-label-sm text-light-on-secondary-container transition-colors hover:text-light-primary dark:text-dark-secondary dark:hover:text-dark-on-surface"
            >
              Tout marquer lu
            </button>
          </header>

          <ul className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
            {notifications.length === 0 && (
              <li className="px-4 py-6 text-center text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Aucune notification
              </li>
            )}
            {notifications.map((notif) => {
              const tone = TONE_BY_TYPE[notif.type] ?? 'reservation';
              const Icon = ICON_BY_TONE[tone];
              return (
                <li key={notif.id}>
                  <button
                    type="button"
                    onClick={() => handleOpenNotification(notif)}
                    className={`flex w-full items-start gap-gutter-sm px-4 py-3 text-left transition-colors duration-state-change hover:bg-light-surface-container dark:hover:bg-dark-surface-container-high ${
                      notif.read
                        ? ''
                        : 'bg-light-surface-container-low dark:bg-dark-surface-container'
                    }`}
                  >
                    <span
                      className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${TONE_CLASSES[tone]}`}
                    >
                      <Icon size={18} aria-hidden="true" />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="flex items-center justify-between gap-gutter-xs">
                        <span className="font-label text-label-md text-light-primary dark:text-dark-on-surface">
                          {LABEL_BY_TYPE[notif.type] ?? 'Notification'}
                        </span>
                        {!notif.read && (
                          <span
                            className="h-2 w-2 shrink-0 rounded-full bg-accent-orange"
                            aria-hidden="true"
                          />
                        )}
                      </span>
                      <span className="text-pretty text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {notificationText(notif)}
                      </span>
                      <span className="text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {timeAgo(notif.date)}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>

          <footer className="border-t border-light-outline-variant bg-light-surface-container-low px-4 py-2.5 text-center dark:border-dark-outline-variant dark:bg-dark-surface-container">
            <button
              type="button"
              onClick={() => navigate(`${gerantPath}/reservations/demandes`)}
              className="inline-flex items-center justify-center gap-1 font-label text-label-md text-light-primary transition-colors hover:text-light-on-secondary-container dark:text-dark-on-surface dark:hover:text-accent-orange"
            >
              Voir mes demandes <span aria-hidden="true">→</span>
            </button>
          </footer>
        </section>
      )}
    </div>
  );
}
