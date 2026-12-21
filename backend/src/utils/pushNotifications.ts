import fetch from 'node-fetch';

interface PushNotificationPayload {
  to: string;
  priority?: 'high' | 'normal';
  content_available?: boolean;
  notification: { title: string; body: string; sound?: string };
  data?: Record<string, any>;
}

interface PushNotificationResponse {
  success: boolean;
  message?: string;
  error?: string;
  invalidToken?: boolean;
}

type NotificationInput =
  | { title: string; body: string; data?: Record<string, any> }
  | string;

function normalizeNotification(
  notification: NotificationInput,
  bodyMaybe?: string,
  dataMaybe?: Record<string, any>
): { title: string; body: string; data?: Record<string, any> } {
  if (typeof notification === 'string') {
    return { title: notification, body: String(bodyMaybe ?? ''), data: dataMaybe };
  }
  return {
    title: String(notification?.title ?? ''),
    body: String(notification?.body ?? ''),
    data: notification?.data,
  };
}

function isInvalidTokenResult(result: any): boolean {
  const err = String(result?.results?.[0]?.error || result?.error || '').toLowerCase();
  return err === 'notregistered' || err === 'invalidregistration' || err.includes('not registered') || err.includes('invalid registration');
}

async function clearInvalidToken(token: string) {
  try {
    const { pool } = await import('../db/pool');
    await pool.query('UPDATE drivers SET device_token = NULL, updated_at = now() WHERE device_token = $1', [token]);
    await pool.query('UPDATE clients SET device_token = NULL, updated_at = now() WHERE device_token = $1', [token]);
  } catch (e) {
    console.warn('[push] failed to clear invalid token:', e);
  }
}

/**
 * Send a push notification using FCM (Firebase Cloud Messaging)
 */
export async function sendPushNotification(
  emailOrToken: string,
  notification: NotificationInput,
  typeOrBody?: string,
  dataMaybe?: Record<string, any>
): Promise<PushNotificationResponse> {
  try {
    const normalized = normalizeNotification(
      notification,
      typeof typeOrBody === 'string' && typeof notification === 'string' ? typeOrBody : undefined,
      dataMaybe
    );
    const type = typeof notification !== 'string' && typeof typeOrBody === 'string' ? typeOrBody : (normalized.data?.type as string | undefined);

    const isEmail = emailOrToken.includes('@');
    let deviceToken = emailOrToken;

    if (isEmail) {
      const { pool } = await import('../db/pool');
      const result = await pool.query('SELECT device_token FROM drivers WHERE email = $1', [emailOrToken]);
      if (result.rows.length === 0 || !result.rows[0].device_token) {
        console.warn(`[push] no device token for driver email`);
        return { success: false, error: 'No device token found for this driver' };
      }
      deviceToken = String(result.rows[0].device_token);
    }

    deviceToken = String(deviceToken || '').trim();
    if (!deviceToken) return { success: false, error: 'Missing device token' };

    const fcmServerKey = process.env.FCM_SERVER_KEY;
    if (!fcmServerKey) {
      console.warn('[push] FCM_SERVER_KEY not configured');
      return { success: false, error: 'FCM server key not configured' };
    }

    const payload: PushNotificationPayload = {
      to: deviceToken,
      priority: 'high',
      content_available: true,
      notification: {
        title: normalized.title,
        body: normalized.body,
        sound: 'default',
      },
      data: {
        ...normalized.data,
        ...(type ? { type } : {}),
        title: normalized.title,
        body: normalized.body,
      },
    };

    let lastError = 'Unknown FCM error';
    for (let attempt = 1; attempt <= 2; attempt++) {
      const response = await fetch('https://fcm.googleapis.com/fcm/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `key=${fcmServerKey}`,
        },
        body: JSON.stringify(payload),
      });

      const text = await response.text();
      let result: any = null;
      try { result = text ? JSON.parse(text) : null; } catch { result = { raw: text }; }

      if (!response.ok) {
        lastError = `FCM API error: ${response.status}`;
        console.warn('[push] FCM HTTP error', { status: response.status, attempt });
        if (response.status >= 500 && attempt < 2) {
          await new Promise((r) => setTimeout(r, 500));
          continue;
        }
        return { success: false, error: lastError };
      }

      const failure = Number(result?.failure ?? 0);
      const successCount = Number(result?.success ?? 0);
      if (failure > 0 || successCount === 0) {
        if (isInvalidTokenResult(result)) {
          await clearInvalidToken(deviceToken);
          console.warn('[push] invalid token cleared');
          return { success: false, error: 'Invalid device token', invalidToken: true };
        }
        lastError = String(result?.results?.[0]?.error || result?.error || lastError);
        console.warn('[push] FCM send failed', { attempt, error: lastError });
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 500));
          continue;
        }
        return { success: false, error: lastError };
      }

      return { success: true, message: 'Notification sent successfully' };
    }

    return { success: false, error: lastError };
  } catch (error) {
    console.error('[push] send failed:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
  }
}

/**
 * Send a push notification using APNS (best-effort legacy wrapper).
 */
export async function sendAPNSNotification(
  deviceToken: string,
  notification: NotificationInput,
  bodyMaybe?: string
): Promise<PushNotificationResponse> {
  try {
    const normalized = normalizeNotification(notification, bodyMaybe);
    const apnsPrivateKey = process.env.APNS_PRIVATE_KEY;
    const apnsKeyId = process.env.APNS_KEY_ID;
    const apnsTeamId = process.env.APNS_TEAM_ID;
    const apnsBundleId = process.env.APNS_BUNDLE_ID;

    if (!apnsPrivateKey || !apnsKeyId || !apnsTeamId || !apnsBundleId) {
      console.warn('[push] APNS credentials not configured');
      return { success: false, error: 'APNS credentials not configured' };
    }

    const payload = {
      aps: {
        alert: { title: normalized.title, body: normalized.body },
        sound: 'default',
        badge: 1,
        'content-available': 1,
      },
      ...normalized.data,
    };

    const response = await fetch('https://api.push.apple.com/3/device/' + deviceToken, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apns-topic': apnsBundleId,
        'apns-expiration': '0',
        'apns-priority': '10',
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.warn('[push] APNS API error', { status: response.status, body: errorText });
      return { success: false, error: `APNS API error: ${response.status}` };
    }

    return { success: true, message: 'Notification sent successfully' };
  } catch (error) {
    console.error('[push] APNS send failed:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
  }
}

/**
 * Send a push notification using the appropriate service based on the token.
 * Compatible signatures:
 * - sendNotification(token, { title, body, data? })
 * - sendNotification(token, title, body)
 */
export async function sendNotification(
  deviceToken: string,
  notification: NotificationInput,
  bodyMaybe?: string,
  dataMaybe?: Record<string, any>
): Promise<PushNotificationResponse> {
  const token = String(deviceToken || '').trim();
  if (!token) return { success: false, error: 'Missing device token' };

  // Heuristic kept for backward compat; FCM tokens are common for Android.
  if (token.startsWith('APA')) {
    return sendAPNSNotification(token, notification, bodyMaybe);
  }
  return sendPushNotification(token, notification, bodyMaybe, dataMaybe);
}
