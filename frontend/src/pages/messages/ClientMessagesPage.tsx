import { useParams } from 'react-router-dom';
import { useUser } from '@clerk/clerk-react';
import { useHomePath } from '../../hooks/useHomePath';
import { useClientUnread } from '../../hooks/useClientUnread';
import useClientNotifications from '../client-compte/useClientNotifications';
import ClientMessagesContent from './ClientMessagesContent';

/**
 * Espace messages du client — conversion de la maquette
 * habici-mes-messages.html : liste des conversations + fil sélectionné.
 * ClientMessagesContent embarque déjà la sidebar et son contenu principal, on se
 * contente donc de lui transmettre les données.
 */
export default function ClientMessagesPage() {
  const { conversationId } = useParams<{ conversationId: string }>();
  const homePath = useHomePath();
  const basePath = `${homePath}/messages`;
  const unreadMessages = useClientUnread();
  const { user } = useUser();
  // Cloche : notifications serveur (course acceptée, paiement…), poll 30 s.
  const { items: clientNotifs, markRead } = useClientNotifications(30_000);

  return (
    <ClientMessagesContent
      basePath={basePath}
      conversationId={conversationId}
      homePath={homePath}
      displayName={user?.firstName || 'Client'}
      profileFirstName={user?.firstName || ''}
      profileLastName={user?.lastName || ''}
      avatarUrl={user?.imageUrl}
      unreadMessages={unreadMessages}
      clientNotifs={clientNotifs}
      onMarkNotifRead={markRead}
    />
  );
}
