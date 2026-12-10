import fetch from 'node-fetch';

interface PushNotificationPayload {
  to: string;
  title: string;
  body: string;
  data?: Record<string, any>;
  priority?: 'high' | 'normal';
  sound?: string;
  badge?: number;
  content_available?: boolean;
}

interface PushNotificationResponse {
  success: boolean;
  message?: string;
  error?: string;
}

/**
 * Send a push notification using FCM (Firebase Cloud Messaging)
 * @param emailOrToken - Email address or device token for the notification
 * @param notification - Notification data
 * @param type - Type of notification (for data field)
 * @returns Promise<PushNotificationResponse>
 */
export async function sendPushNotification(
  emailOrToken: string,
  notification: {
    title: string;
    body: string;
    data?: Record<string, any>;
  },
  type?: string
): Promise<PushNotificationResponse> {
  try {
    // Check if emailOrToken looks like an email address
    const isEmail = emailOrToken.includes('@');
    let deviceToken = emailOrToken;

    if (isEmail) {
      // Look for device token in the database
      const { pool } = await import('../db/pool');
      const result = await pool.query(
        'SELECT device_token FROM drivers WHERE email = $1',
        [emailOrToken]
      );
      
      if (result.rows.length === 0 || !result.rows[0].device_token) {
        console.warn(`No device token found for driver: ${emailOrToken}`);
        return {
          success: false,
          error: 'No device token found for this driver'
        };
      }
      
      deviceToken = result.rows[0].device_token;
    }

    // Check if FCM credentials are available
    const fcmServerKey = process.env.FCM_SERVER_KEY;
    if (!fcmServerKey) {
      console.error('FCM_SERVER_KEY environment variable is required');
      return {
        success: false,
        error: 'FCM server key not configured'
      };
    }

    const payload: PushNotificationPayload = {
      to: deviceToken,
      title: notification.title,
      body: notification.body,
      priority: 'high',
      content_available: true,
      data: {
        ...(notification.data || {}),
        type: type || 'default'
      }
    };

    const response = await fetch('https://fcm.googleapis.com/fcm/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `key=${fcmServerKey}`
      },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error('FCM API error:', errorText);
      return {
        success: false,
        error: `FCM API error: ${response.status} - ${errorText}`
      };
    }

    const result = (await response.json()) as { success?: boolean; error?: string };
    
    if (result.success) {
      return {
        success: true,
        message: 'Notification sent successfully'
      };
    } else {
      return {
        success: false,
        error: result.error || 'Unknown FCM error'
      };
    }
    
  } catch (error) {
    console.error('Failed to send push notification:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error'
    };
  }
}

/**
 * Send a push notification using APNS (Apple Push Notification Service)
 * @param deviceToken - Device token for the notification
 * @param notification - Notification data
 * @returns Promise<PushNotificationResponse>
 */
export async function sendAPNSNotification(
  deviceToken: string,
  notification: {
    title: string;
    body: string;
    data?: Record<string, any>;
  }
): Promise<PushNotificationResponse> {
  try {
    // Check if APNS credentials are available
    const apnsPrivateKey = process.env.APNS_PRIVATE_KEY;
    const apnsKeyId = process.env.APNS_KEY_ID;
    const apnsTeamId = process.env.APNS_TEAM_ID;
    const apnsBundleId = process.env.APNS_BUNDLE_ID;
    
    if (!apnsPrivateKey || !apnsKeyId || !apnsTeamId || !apnsBundleId) {
      console.error('APNS credentials not configured');
      return {
        success: false,
        error: 'APNS credentials not configured'
      };
    }

    const payload = {
      aps: {
        alert: {
          title: notification.title,
          body: notification.body
        },
        sound: 'default',
        badge: 1,
        contentAvailable: true
      },
      ...(notification.data && { data: notification.data })
    };

    const response = await fetch('https://api.push.apple.com/3/device/' + deviceToken, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apns-topic': apnsBundleId,
        'apns-expiration': '0',
        'apns-priority': '10'
      },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error('APNS API error:', errorText);
      return {
        success: false,
        error: `APNS API error: ${response.status} - ${errorText}`
      };
    }

    const result = (await response.json()) as { success?: boolean; error?: string };
    
    return {
      success: true,
      message: 'Notification sent successfully'
    };
    
  } catch (error) {
    console.error('Failed to send APNS notification:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error'
    };
  }
}

/**
 * Send a push notification using the appropriate service based on the token
 * @param deviceToken - Device token for the notification
 * @param notification - Notification data
 * @returns Promise<PushNotificationResponse>
 */
export async function sendNotification(
  deviceToken: string,
  notification: {
    title: string;
    body: string;
    data?: Record<string, any>;
  }
): Promise<PushNotificationResponse> {
  // Simple heuristic: if token starts with 'APA', it's likely an APNS token
  if (deviceToken.startsWith('APA')) {
    return sendAPNSNotification(deviceToken, notification);
  } else {
    return sendPushNotification(deviceToken, notification);
  }
}