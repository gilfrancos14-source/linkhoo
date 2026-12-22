import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMarket } from '../../contexts/MarketContext';
import ClientIcon from '../../components/client/ClientIcon';
import type { ClientNotification } from '../../lib/notifications';

/**
 * Toast des notifications taxi de l'espace client.
 *
 * Le backend notifie le client dans `client_notifications` quand le chauffeur
 * accepte la mission (`taxi_accepted`), quand un remplaçant est trouvé
 * (`taxi_reassigned`) et quand la recherche d'un remplaçant continue
 * (`taxi_no_driver`). Ce composant surveille la liste pollée par
 * `useClientNotifications` et signale les arrivées récentes, sans re-toaster
 * les notifications déjà présentes au premier chargement.
 */

const TOAST_DURATION_MS = 8_000;

const TAXI_TOAST_TYPES = new Set<ClientNotification['type']>([
  'taxi_accepted',
  'taxi_reassigned',
  'taxi_no_driver',
]);

function toastTitle(type: ClientNotification['type']): string {
  if (type === 'taxi_reassigned') return 'Votre chauffeur a été remplacé';
  if (type === 'taxi_no_driver') return 'Recherche d’un autre chauffeur';
  return 'Votre chauffeur a accepté la course';
}

function toastAction(type: ClientNotification['type']): string {
  return type === 'taxi_accepted' ? 'Payer la course' : 'Voir ma course';
}

export interface ClientTaxiNotificationToastProps {
  notifs: ClientNotification[];
}

export default function ClientTaxiNotificationToast({ notifs }: ClientTaxiNotificationToastProps) {
  const { market } = useMarket();
  const navigate = useNavigate();
  const base = `/${market.toLowerCase()}`;

  const [toast, setToast] = useState<ClientNotification | null>(null);
  const seenRef = useRef<Set<string> | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (seenRef.current === null) {
      // Premier chargement : on mémorise l'existant. Une notification taxi
      // très récente (< 2 min) est tout de même signalée, pour le cas où le
      // client recharge la page juste après l'événement.
      seenRef.current = new Set(notifs.map((n) => n.id));
      const justNow = notifs.find((n) => {
        if (!TAXI_TOAST_TYPES.has(n.type) || n.read || !n.date) return false;
        const t = Date.parse(n.date);
        return Number.isFinite(t) && Date.now() - t < 120_000;
      });
      if (justNow) setToast(justNow);
      return;
    }
    const seen = seenRef.current;
    const fresh = notifs.filter((n) => TAXI_TOAST_TYPES.has(n.type) && !n.read && !seen.has(n.id));
    for (const n of notifs) seen.add(n.id);
    if (fresh.length === 0) return;

    setToast(fresh[0]);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setToast(null), TOAST_DURATION_MS);
  }, [notifs]);

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  }, []);

  if (!toast) return null;

  return (
    <div
      cdash-maq=""
      role="status"
      aria-live="polite"
      className="cdash-maq fixed z-50 inset-x-4 bottom-24 sm:inset-x-auto sm:right-6 sm:bottom-6 sm:max-w-sm rounded-lg bg-light-surface-container-lowest border border-light-surface-variant shadow-xl overflow-hidden"
    >
      <div className="flex items-start gap-3 p-4">
        <span className="w-10 h-10 rounded-full bg-light-secondary-container text-light-secondary flex items-center justify-center shrink-0">
          <ClientIcon name="local_taxi" className="text-title-lg" filled={true} />
        </span>
        <div className="flex-1 min-w-0 flex flex-col gap-1">
          <p className="font-headline text-title-sm text-light-primary-container">{toastTitle(toast.type)}</p>
          <p className="text-body-sm text-light-on-surface-variant text-pretty">{toast.message}</p>
          <div className="flex items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => { setToast(null); navigate(`${base}/compte?view=stays`); }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-light-secondary text-light-on-secondary font-label text-label-md hover:opacity-95 transition-colors duration-state-change"
            >
              <ClientIcon
                name={toast.type === 'taxi_accepted' ? 'payments' : 'local_taxi'}
                className="text-title-sm"
              />
              <span>{toastAction(toast.type)}</span>
            </button>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="font-label text-label-md text-light-on-surface-variant hover:text-light-primary-container transition-colors duration-state-change"
            >
              Plus tard
            </button>
          </div>
        </div>
        <button
          type="button"
          aria-label="Fermer la notification"
          onClick={() => setToast(null)}
          className="w-8 h-8 -mt-1 -mr-1 rounded-full flex items-center justify-center text-light-on-surface-variant hover:bg-light-surface-container-low shrink-0"
        >
          <ClientIcon name="close" className="text-title-md" />
        </button>
      </div>
    </div>
  );
}
