import { dbAdmin } from '../config/db';

/**
 * Notification de changement (canal broadcast optionnel).
 *
 * Le backend notifie uniquement qu'une liste de notifications a chang� :
 * le contenu reste dans la base et le frontend reinterroge l'API.
 *
 * Avec le pilote PostgreSQL actuel, la publication est un no-op (pas de canal
 * realtime). Les appels sont conserv�s pour ne pas modifier les routes.
 */
export type NotificationAudience = 'admin' | 'gerant' | 'client';

interface BroadcastChannel {
  subscribe(): unknown;
  send(payload: unknown): Promise<{ error?: unknown }> | unknown;
}

const channels = new Map<NotificationAudience, BroadcastChannel>();

function realtimeEnabled(): boolean {
  const client = dbAdmin as unknown as { channel?: unknown };
  return typeof client.channel === 'function';
}

function channelFor(audience: NotificationAudience): BroadcastChannel | null {
  if (!realtimeEnabled()) return null;
  try {
    const client = dbAdmin as unknown as { channel?: (name: string) => BroadcastChannel };
    if (typeof client.channel !== 'function') return null;
    let channel = channels.get(audience);
    if (!channel) {
      channel = client.channel(`ilehya:notifications:${audience}`);
      void channel.subscribe();
      channels.set(audience, channel);
    }
    return channel;
  } catch {
    return null;
  }
}

export async function publishNotificationChanged(...audiences: NotificationAudience[]): Promise<void> {
  for (const audience of audiences) {
    try {
      const channel = channelFor(audience);
      if (!channel) continue;
      const result = (await channel.send({ type: 'broadcast', event: 'changed', payload: {} })) as { error?: unknown } | undefined;
      if (result?.error) {
        console.error('[realtime] publication impossible:', audience, result.error instanceof Error ? result.error.message : result.error);
      }
    } catch (err) {
      console.error('[realtime] publication impossible:', audience, err instanceof Error ? err.message : err);
    }
  }
}
