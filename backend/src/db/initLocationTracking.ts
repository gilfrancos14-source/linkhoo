import { query } from './pool';

/**
 * Initialise les tables nécessaires au suivi de position des chauffeurs.
 * Idempotent : peut être appelé à chaque démarrage du serveur.
 */
export async function initializeLocationTrackingTables(): Promise<void> {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS driver_location_history (
        id SERIAL PRIMARY KEY,
        driver_id TEXT NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
        location JSONB NOT NULL,
        created_at TIMESTAMPTZ DEFAULT now()
      );
    `);

    await query(`
      ALTER TABLE drivers ADD COLUMN IF NOT EXISTS last_location JSONB;
    `);

    await query(`
      ALTER TABLE drivers ADD COLUMN IF NOT EXISTS is_online BOOLEAN DEFAULT false;
    `);

    await query(`
      CREATE INDEX IF NOT EXISTS idx_driver_location_history_driver_id
      ON driver_location_history (driver_id);
    `);

    await query(`
      CREATE INDEX IF NOT EXISTS idx_driver_location_history_created_at
      ON driver_location_history (created_at);
    `);

    console.log('[tracking] Tables de suivi de position initialisées');
  } catch (error) {
    console.error('[tracking] Erreur lors de l\'initialisation des tables:', error);
    throw error;
  }
}

/**
 * Supprime l'historique de plus de 30 jours.
 */
export async function cleanupOldLocationHistory(): Promise<number> {
  try {
    const result = await query(`
      DELETE FROM driver_location_history
      WHERE created_at < now() - interval '30 days';
    `);
    return result.rowCount ?? 0;
  } catch (error) {
    console.error('[tracking] Erreur lors du nettoyage de l\'historique:', error);
    throw error;
  }
}

/**
 * Statistiques de suivi de position.
 */
export async function getLocationTrackingStats(): Promise<{
  totalDrivers: number;
  onlineDrivers: number;
  activeDrivers: number;
  totalLocationUpdates: number;
}> {
  try {
    const [driverStats, locationStats] = await Promise.all([
      query(`
        SELECT
          count(*) AS total_drivers,
          count(*) FILTER (WHERE is_online = true) AS online_drivers,
          count(*) FILTER (WHERE is_available = true) AS active_drivers
        FROM drivers
      `),
      query(`SELECT count(*) AS total_updates FROM driver_location_history`),
    ]);

    return {
      totalDrivers: Number(driverStats.rows[0].total_drivers),
      onlineDrivers: Number(driverStats.rows[0].online_drivers),
      activeDrivers: Number(driverStats.rows[0].active_drivers),
      totalLocationUpdates: Number(locationStats.rows[0].total_updates),
    };
  } catch (error) {
    console.error('[tracking] Erreur lors de la lecture des statistiques:', error);
    throw error;
  }
}
