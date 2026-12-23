/**
 * Configuration des tâches planifiées (jobs)
 */

export interface JobConfig {
  name: string;
  interval: number; // en millisecondes
  handler: () => Promise<void>;
  enabled: boolean;
}

export const JOBS: JobConfig[] = [
  {
    name: 'expireUnpaidConfirmed',
    interval: 24 * 60 * 60 * 1000, // Toutes les 24 heures
    handler: async () => {
      const { expireUnpaidConfirmed } = await import('../jobs/expireUnpaidConfirmed');
      await expireUnpaidConfirmed();
    },
    enabled: process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'development',
  },
  {
    name: 'reservationReminders',
    interval: 60 * 60 * 1000, // Toutes les heures
    handler: async () => {
      const { sendReservationReminders } = await import('../jobs/reservationReminders');
      await sendReservationReminders();
    },
    enabled: process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'development',
  },
  {
    name: 'expireStalePending',
    interval: 6 * 60 * 60 * 1000, // Toutes les 6 heures
    handler: async () => {
      const { expireStalePending } = await import('../jobs/expireStalePending');
      await expireStalePending();
    },
    enabled: process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'development',
  },
  {
    name: 'expireStalePendingMissions',
    interval: 5 * 60 * 1000, // Toutes les 5 minutes
    handler: async () => {
      const { expireStalePendingMissions } = await import('../services/taxiMissionExpiry');
      await expireStalePendingMissions();
    },
    enabled: process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'development',
  },
  {
    name: 'expireUnpaidAcceptedMissions',
    interval: 2 * 60 * 1000, // Toutes les 2 minutes
    handler: async () => {
      const { expireUnpaidAcceptedMissions } = await import('../services/taxiMissionPaymentTimeout');
      await expireUnpaidAcceptedMissions();
    },
    enabled:
      (process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'development') &&
      process.env.TAXI_PAYMENT_TIMEOUT_ENABLED !== 'false',
  },
  {
    name: 'redispatchUnassignedTaxiMissions',
    interval: 60 * 1000, // Toutes les minutes
    handler: async () => {
      const { redispatchUnassignedTaxiMissions } = await import('../services/taxiRedispatch');
      await redispatchUnassignedTaxiMissions();
    },
    enabled:
      (process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'development') &&
      process.env.TAXI_REDISPATCH_ENABLED !== 'false',
  },
  {
    name: 'receiptRetry',
    interval: 5 * 60 * 1000, // Toutes les 5 minutes
    handler: async () => {
      const { retryPendingReceipts } = await import('../jobs/receiptRetry');
      await retryPendingReceipts();
    },
    enabled: process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'development',
  },
];

/**
 * Lance toutes les tâches planifiées activées
 */
export function startScheduledJobs(): () => void {
  const intervals: NodeJS.Timeout[] = [];
  
  JOBS.forEach(job => {
    if (job.enabled) {
      console.log(`[Jobs] Démarrage de la tâche planifiée: ${job.name} (toutes ${job.interval / 1000 / 60 / 60}h)`);
      
      // Exécution immédiate puis à intervalles réguliers
      intervals.push(setInterval(job.handler, job.interval));
      job.handler().catch(error => {
        console.error(`[Jobs] Erreur dans la tâche ${job.name}:`, error);
      });
    }
  });
  
  // Retourne une fonction pour arrêter toutes les tâches
  return () => {
    intervals.forEach(clearInterval);
    console.log('[Jobs] Toutes les tâches planifiées ont été arrêtées');
  };
}