import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ClientNotification } from '../../lib/notifications';
import { clientNotifItems } from './clientNotifItems';
import { useMarket } from '../../contexts/MarketContext';

/**
 * Cloche de notifications de l'espace client, réutilisée par toutes les pages
 * (accueil, séjours, messages, favoris, profil).
 *
 * Elle affiche les notifications serveur (`client_notifications` : course
 * acceptée, paiement, décisions…) et peut recevoir des lignes supplémentaires
 * (`extraRows`, ex. derniers messages) ainsi qu'un compteur additionnel pour
 * la pastille (`extraUnreadCount`).
 */
export interface ClientNotifBellProps {
  clientNotifs: ClientNotification[];
  onMarkNotifRead: (id: string) => void;
  /** Lignes affichées après les notifications serveur (messages, etc.). */
  extraRows?: ReactNode;
  /** Compteur supplémentaire de la pastille (ex. messages non lus). */
  extraUnreadCount?: number;
  /** Libellé affiché quand il n'y a rien à montrer. */
  emptyLabel?: string;
  /** Identifiant du bouton (sélecteurs/tests). */
  id?: string;
}

export default function ClientNotifBell({
  clientNotifs,
  onMarkNotifRead,
  extraRows,
  extraUnreadCount = 0,
  emptyLabel = 'Aucune notification pour le moment.',
  id = 'notif-btn',
}: ClientNotifBellProps) {
  const { market } = useMarket();
  const navigate = useNavigate();
  const base = `/${market.toLowerCase()}`;

  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const items = clientNotifItems(clientNotifs, base);
  const unreadServer = clientNotifs.filter((n) => !n.read).length;
  const badge = unreadServer + extraUnreadCount;
  const hasExtra = Array.isArray(extraRows) ? extraRows.length > 0 : Boolean(extraRows);

  return (
    <div ref={wrapRef} className="relative">
      <button
        id={id}
        type="button"
        aria-label="Notifications"
        aria-expanded={open}
        aria-controls="notifications-panel"
        onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}
        className="relative inline-flex items-center justify-center w-10 h-10 rounded-full bg-light-surface border border-light-surface-variant text-light-on-surface hover:bg-light-surface-container-low transition-colors duration-state-change"
      >
        <span className="material-symbols-outlined text-title-lg" aria-hidden="true">notifications</span>
        {badge > 0 && <span className="absolute top-2 right-2.5 w-2 h-2 rounded-full bg-secondary-60" />}
      </button>
      {open && (
        <div id="notifications-panel" role="dialog" aria-label="Notifications reçues" className="fixed inset-x-4 top-20 sm:absolute sm:inset-x-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-96 rounded-lg bg-light-surface-container-lowest border border-light-surface-variant shadow-xl z-50 overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-light-surface-variant bg-light-surface">
            <div className="flex items-center gap-2">
              <h3 className="font-headline text-title-sm text-light-primary-container">Notifications</h3>
              <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-full bg-light-secondary-container text-light-on-secondary-container font-label text-label-md">{badge}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                for (const n of clientNotifs) if (!n.read) onMarkNotifRead(n.id);
                setOpen(false);
              }}
              className="font-label text-label-md text-light-secondary hover:underline"
            >
              Tout marquer comme lu
            </button>
          </div>
          <div className="divide-y divide-light-surface-variant max-h-80 overflow-y-auto">
            {items.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => {
                  if (n.unread) onMarkNotifRead(n.id.slice('client-'.length));
                  setOpen(false);
                  navigate(n.to);
                }}
                className={`w-full text-left flex items-start gap-3 px-4 py-3 hover:bg-light-surface-container-low transition-colors duration-state-change ${n.unread ? 'bg-light-secondary-container/25' : ''}`}
              >
                <span className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${n.iconClass}`}>
                  <span className="material-symbols-outlined text-title-md" aria-hidden="true">{n.icon}</span>
                </span>
                <span className="flex-1 min-w-0 flex flex-col gap-0.5">
                  <span className="flex items-center justify-between gap-2">
                    <span className="font-label text-label-md text-light-on-surface truncate">{n.title}</span>
                    {n.unread && <span className="notif-unread-dot w-2 h-2 rounded-full bg-secondary-60 shrink-0" />}
                  </span>
                  <span className="text-body-sm text-light-on-surface-variant text-pretty">{n.body}</span>
                  {n.date && <span className="text-body-sm text-light-on-surface-variant tabular-nums">{n.date}</span>}
                </span>
              </button>
            ))}
            {items.length === 0 && !hasExtra && (
              <div className="px-4 py-6 text-body-sm text-light-on-surface-variant text-center">{emptyLabel}</div>
            )}
            {extraRows}
          </div>
        </div>
      )}
    </div>
  );
}
