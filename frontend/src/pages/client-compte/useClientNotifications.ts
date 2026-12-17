import { useCallback, useEffect, useState } from 'react';
import {
  getClientNotifications,
  markClientNotificationAsRead,
  type ClientNotification,
} from '../../lib/notifications';

/**
 * Notifications de l'espace client (table `client_notifications`), pollées
 * toutes les 15 s : une seule sonde partagée par la cloche du tableau de bord
 * et le toast « course acceptée », pour rester sous le limiteur serveur.
 */
export function useClientNotifications(pollMs = 15_000) {
  const [items, setItems] = useState<ClientNotification[]>([]);

  const markRead = useCallback((id: string) => {
    setItems((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
    void markClientNotificationAsRead(id).catch(() => {
      // Échec réseau : l'état local reste cohérent, le prochain poll rafraîchit.
    });
  }, []);

  useEffect(() => {
    let alive = true;
    const refresh = () => {
      getClientNotifications()
        .then((list) => { if (alive) setItems(list); })
        .catch(() => { /* hors ligne : on garde l'existant */ });
    };
    refresh();
    const timer = window.setInterval(refresh, pollMs);
    return () => { alive = false; window.clearInterval(timer); };
  }, [pollMs]);

  return { items, markRead };
}

export default useClientNotifications;
