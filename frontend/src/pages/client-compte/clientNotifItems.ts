import type { ClientNotification } from '../../lib/notifications';

/**
 * Transformation des notifications serveur (`client_notifications`) en items
 * d'affichage pour les cloches de l'espace client : icône, titre et lien
 * d'après le type. Partagé par le tableau de bord et « Mes séjours ».
 */
export interface ClientNotifItem {
  id: string;
  icon: string;
  iconClass: string;
  title: string;
  body: string;
  date: string;
  to: string;
  unread: boolean;
}

const META: Record<string, { icon: string; iconClass: string; title: string; to: string }> = {
  taxi_accepted: { icon: 'local_taxi', iconClass: 'bg-light-secondary-container text-light-secondary', title: 'Course acceptée', to: 'stays' },
  taxi_reassigned: { icon: 'local_taxi', iconClass: 'bg-light-secondary-container text-light-secondary', title: 'Chauffeur remplacé', to: 'stays' },
  taxi_no_driver: { icon: 'local_taxi', iconClass: 'bg-light-secondary-container text-light-secondary', title: 'Recherche de chauffeur', to: 'stays' },
  payment_succeeded: { icon: 'payments', iconClass: 'bg-light-success-container text-light-on-success-container', title: 'Paiement confirmé', to: 'stays' },
  payment_failed: { icon: 'payments', iconClass: 'bg-light-error-container text-light-on-error-container', title: 'Paiement échoué', to: 'stays' },
  payment_refunded: { icon: 'payments', iconClass: 'bg-light-success-container text-light-on-success-container', title: 'Remboursement effectué', to: 'stays' },
  reservation_confirmed: { icon: 'event_available', iconClass: 'bg-light-secondary-container text-light-secondary', title: 'Réservation confirmée', to: 'stays' },
  reservation_rejected: { icon: 'event_busy', iconClass: 'bg-light-error-container text-light-on-error-container', title: 'Réservation refusée', to: 'stays' },
  reservation_cancelled: { icon: 'event_busy', iconClass: 'bg-light-error-container text-light-on-error-container', title: 'Réservation annulée', to: 'stays' },
  reservation_no_show: { icon: 'event_busy', iconClass: 'bg-light-error-container text-light-on-error-container', title: 'Réservation no-show', to: 'stays' },
  new_message: { icon: 'chat_bubble', iconClass: 'bg-primary-95 text-light-primary-container', title: 'Nouveau message', to: 'messages' },
};

function formatDayMonth(value: string | null | undefined): string {
  if (!value) return '';
  const [y, m, d] = value.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return '';
  const date = new Date(y, m - 1, d);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' }).replace('.', '');
}

export function clientNotifItems(clientNotifs: ClientNotification[], base: string): ClientNotifItem[] {
  return clientNotifs.map((n) => {
    const meta = META[n.type] ?? {
      icon: 'notifications',
      iconClass: 'bg-light-surface-container-low text-light-primary-container',
      title: 'Notification',
      to: 'compte',
    };
    const to = meta.to === 'messages' ? `${base}/messages` : meta.to === 'stays' ? `${base}/compte?view=stays` : `${base}/compte`;
    return {
      id: `client-${n.id}`,
      icon: meta.icon,
      iconClass: meta.iconClass,
      title: meta.title,
      body: n.roomTitle ? `${n.roomTitle} : ${n.message}` : n.message,
      date: formatDayMonth(n.date),
      to,
      unread: !n.read,
    };
  });
}

export default clientNotifItems;
