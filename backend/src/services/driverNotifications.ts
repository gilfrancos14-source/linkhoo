import { sendPushNotification } from '../utils/pushNotifications';

export interface NotificationData {
  title: string;
  body: string;
  data?: Record<string, any>;
}

/**
 * Send notification to driver
 * @param deviceToken - Device token for push notification
 * @param notification - Notification data
 * @returns Promise<void>
 */
export async function sendDriverNotification(
  deviceToken: string,
  notification: NotificationData
): Promise<void> {
  try {
    await sendPushNotification(deviceToken, notification);
  } catch (error) {
    console.error('Failed to send driver notification:', error);
    // In a production environment, you might want to implement retry logic
    // or store failed notifications for later delivery
  }
}

/**
 * Send new mission notification to driver
 * @param deviceToken - Device token for push notification
 * @param pickupAddress - Pickup address
 * @param destinationAddress - Destination address
 * @param estimatedPrice - Estimated price for the mission
 * @returns Promise<void>
 */
export async function sendNewMissionNotification(
  deviceToken: string,
  pickupAddress: string,
  destinationAddress: string,
  estimatedPrice: number
): Promise<void> {
  const notification: NotificationData = {
    title: 'Nouvelle Mission',
    body: `Vous avez une nouvelle mission de ${pickupAddress} à ${destinationAddress}. Prix estimé: ${estimatedPrice} XOF`,
    data: {
      type: 'new_mission',
      pickupAddress,
      destinationAddress,
      estimatedPrice
    }
  };
  
  await sendDriverNotification(deviceToken, notification);
}

/**
 * Send mission accepted notification to driver
 * @param deviceToken - Device token for push notification
 * @returns Promise<void>
 */
export async function sendMissionAcceptedNotification(
  deviceToken: string
): Promise<void> {
  const notification: NotificationData = {
    title: 'Mission Acceptée',
    body: 'Votre mission a été acceptée par le client',
    data: {
      type: 'mission_accepted'
    }
  };
  
  await sendDriverNotification(deviceToken, notification);
}

/**
 * Send mission completed notification to driver
 * @param deviceToken - Device token for push notification
 * @param earnings - Earnings from the mission
 * @returns Promise<void>
 */
export async function sendMissionCompletedNotification(
  deviceToken: string,
  earnings: number
): Promise<void> {
  const notification: NotificationData = {
    title: 'Mission Terminée',
    body: `Mission terminée. Vous avez gagné ${earnings} XOF`,
    data: {
      type: 'mission_completed',
      earnings
    }
  };
  
  await sendDriverNotification(deviceToken, notification);
}

/**
 * Send payment notification to driver
 * @param deviceToken - Device token for push notification
 * @param amount - Payment amount
 * @returns Promise<void>
 */
export async function sendPaymentNotification(
  deviceToken: string,
  amount: number
): Promise<void> {
  const notification: NotificationData = {
    title: 'Paiement Réçu',
    body: `Vous avez reçu un paiement de ${amount} XOF`,
    data: {
      type: 'payment_received',
      amount
    }
  };
  
  await sendDriverNotification(deviceToken, notification);
}

/**
 * Send verification status notification to driver
 * @param deviceToken - Device token for push notification
 * @param status - Verification status ('approved' or 'rejected')
 * @param rejectionReason - Reason for rejection if applicable
 * @returns Promise<void>
 */
export async function sendVerificationStatusNotification(
  deviceToken: string,
  status: 'approved' | 'rejected',
  rejectionReason?: string
): Promise<void> {
  let title, body;
  
  if (status === 'approved') {
    title = 'Vérification Approuvée';
    body = 'Votre compte a été vérifié avec succès';
  } else {
    title = 'Vérification Rejetée';
    body = rejectionReason || 'Veuillez soumettre des documents valides';
  }
  
  const notification: NotificationData = {
    title,
    body,
    data: {
      type: 'verification_status',
      status
    }
  };
  
  await sendDriverNotification(deviceToken, notification);
}

/**
 * Send availability update notification to driver
 * @param deviceToken - Device token for push notification
 * @param isAvailable - New availability status
 * @returns Promise<void>
 */
export async function sendAvailabilityUpdateNotification(
  deviceToken: string,
  isAvailable: boolean
): Promise<void> {
  const notification: NotificationData = {
    title: isAvailable ? 'Disponible' : 'Indisponible',
    body: isAvailable ? 'Vous êtes maintenant disponible pour les missions' : 'Vous êtes maintenant indisponible',
    data: {
      type: 'availability_update',
      isAvailable
    }
  };
  
  await sendDriverNotification(deviceToken, notification);
}