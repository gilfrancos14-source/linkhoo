/**
 * Façade de notifications unifiées pour le domaine taxi.
 *
 * Les routes taxis (taxi-bookings, messages) et les services internes
 * (driverNotifications) appellent `sendNotification(deviceToken, title, body)`.
 * Ce module expose cette signature standard tout en déléguant au canal push
 * réel (`utils/pushNotifications`).
 */

import { sendNotification as sendPushNotificationByToken } from '../utils/pushNotifications';

export interface NotificationInput {
  /** Token device push (FCM/APNS) ou identifiant de canal. */
  readonly deviceToken: string;
  readonly title: string;
  readonly body: string;
  readonly data?: Record<string, any>;
}

export async function sendNotification(
  deviceToken: string,
  title: string,
  body: string,
  data?: Record<string, any>,
): Promise<void> {
  try {
    await sendPushNotificationByToken(deviceToken, { title, body, data });
  } catch (error) {
    // Fire-and-forget : une panne de push ne doit jamais faire échouer la
    // mission, le message ou la notification côté route.
    console.error('[notifications] Échec envoi push:', error);
  }
}

export async function notifyNewMessage(params: {
  readonly deviceToken: string;
  readonly title: string;
  readonly body: string;
}): Promise<void> {
  await sendNotification(params.deviceToken, params.title, params.body);
}
