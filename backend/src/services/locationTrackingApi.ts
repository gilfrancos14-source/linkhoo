import { pool } from '../db/pool';
import {
  LOCATION_TRACKING_CONFIG,
  LOCATION_TRACKING_ERRORS,
  isLocationValid,
  isLocationAccurate,
  isDriverMoving,
  formatLocationData
} from '../config/locationTracking';

/**
 * Position diffusée aux clients abonnés (structure compatible avec le
 * message WebSocket `location_update`).
 */
export interface DriverLocationPayload {
  driverId: string;
  latitude: number;
  longitude: number;
  timestamp: string;
  accuracy?: number | null;
  speed?: number | null;
  /** Mission active du chauffeur (si applicable) : ETA pour le suivi client. */
  missionId?: string;
  etaSeconds?: number;
  remainingDistanceMeters?: number;
}

/**
 * Contrat minimal pour diffuser une position. Implémenté par
 * LocationTrackingService (WebSocket) sans dépendance circulaire.
 */
export interface DriverLocationBroadcaster {
  broadcastDriverLocation(driverId: string, location: DriverLocationPayload): void;
}

/**
 * Enhanced Location Tracking API Service
 * 
 * This service provides methods for tracking driver locations with additional features:
 * - Location validation and accuracy checks
 * - Geofence detection
 * - Movement analysis
 * - Batch operations
 * - Caching support
 */
export class LocationTrackingApiService {
  private broadcaster: DriverLocationBroadcaster | null = null;

  /**
   * Branche le service WebSocket : toute position écrite ici est ensuite
   * diffusée aux clients qui suivent le chauffeur.
   */
  setBroadcaster(broadcaster: DriverLocationBroadcaster): void {
    this.broadcaster = broadcaster;
  }

  /**
   * Update driver location with validation and additional processing
   */
  async updateDriverLocation(
    driverId: string,
    location: { latitude: number; longitude: number; accuracy?: number; speed?: number },
    options: { skipMissionIngest?: boolean } = {},
  ): Promise<{
    success: boolean;
    message: string;
    data?: any;
    warnings?: string[];
  }> {
    try {
      // Validate location data
      if (!isLocationValid(location.latitude, location.longitude)) {
        return {
          success: false,
          message: LOCATION_TRACKING_ERRORS.INVALID_COORDINATES,
          warnings: ['Invalid coordinates provided']
        };
      }

      const warnings: string[] = [];

      // Check location accuracy
      if (location.accuracy && !isLocationAccurate(location.accuracy)) {
        warnings.push('Location accuracy is below threshold');
      }

      // Format location data
      const formattedLocation = formatLocationData(location);

      // Update driver location in database
      await pool.query(
        'UPDATE drivers SET last_location = $1, updated_at = now() WHERE id = $2',
        [JSON.stringify(formattedLocation), driverId]
      );

      // Store location in history
      await pool.query(
        'INSERT INTO driver_location_history (driver_id, location, created_at) VALUES ($1, $2, now())',
        [driverId, JSON.stringify(formattedLocation)]
      );

      // Si le chauffeur a une mission active, alimenter le suivi de mission
      // (points GPS + ETA) : ainsi tous les canaux (WS, REST générique) sont
      // couverts, pas seulement l'endpoint mission-tracking dédié.
      let missionTracking: { missionId: string; etaSeconds?: number; remainingDistanceMeters?: number } | null = null;
      if (!options.skipMissionIngest) {
        try {
          const { ingestActiveMissionLocation } = await import('./missionTrackingService');
          const snapshot = await ingestActiveMissionLocation(driverId, {
            lat: location.latitude,
            lng: location.longitude,
            accuracy: location.accuracy,
            speed: location.speed,
            timestamp: formattedLocation.timestamp,
          });
          if (snapshot) {
            missionTracking = {
              missionId: snapshot.missionId,
              etaSeconds: snapshot.eta.seconds ?? undefined,
              remainingDistanceMeters: snapshot.eta.remainingDistanceMeters ?? undefined,
            };
          }
        } catch (missionErr) {
          console.warn('[location] mission tracking ingest failed:', missionErr instanceof Error ? missionErr.message : missionErr);
        }
      }

      const broadcastPayload: DriverLocationPayload = {
        ...formattedLocation,
        driverId,
      };
      if (missionTracking) {
        broadcastPayload.missionId = missionTracking.missionId;
        if (missionTracking.etaSeconds != null) broadcastPayload.etaSeconds = missionTracking.etaSeconds;
        if (missionTracking.remainingDistanceMeters != null) broadcastPayload.remainingDistanceMeters = missionTracking.remainingDistanceMeters;
      }

      // Diffusion temps réel vers les clients qui suivent ce chauffeur.
      // Le broadcaster est injecté au démarrage du serveur (index.ts).
      this.broadcaster?.broadcastDriverLocation(driverId, broadcastPayload);

      // Check if driver is moving
      let movementStatus = 'unknown';
      if (location.speed !== undefined) {
        movementStatus = isDriverMoving(location.speed) ? 'moving' : 'stationary';
      }

      return {
        success: true,
        message: 'Location updated successfully',
        data: {
          driverId,
          location: formattedLocation,
          movementStatus,
          warnings
        }
      };
    } catch (error) {
      console.error('Update driver location error:', error);
      return {
        success: false,
        message: LOCATION_TRACKING_ERRORS.LOCATION_UPDATE_FAILED,
        warnings: [error instanceof Error ? error.message : 'Unknown error']
      };
    }
  }

  /**
   * Get current driver location with additional metadata
   */
  async getDriverLocation(driverId: string): Promise<{
    success: boolean;
    message: string;
    data?: any;
    error?: string;
  }> {
    try {
      const result = await pool.query(
        'SELECT last_location, updated_at FROM drivers WHERE id = $1',
        [driverId]
      );

      if (result.rows.length === 0) {
        return {
          success: false,
          message: LOCATION_TRACKING_ERRORS.DRIVER_NOT_FOUND,
          error: 'Driver not found'
        };
      }

      const driverData = result.rows[0];
      const location = driverData.last_location ? JSON.parse(driverData.last_location) : null;

      if (!location) {
        return {
          success: true,
          message: 'Driver location not available',
          data: {
            driverId,
            location: null,
            lastUpdated: driverData.updated_at
          }
        };
      }

      // Calculate age of location
      const locationAge = Date.now() - new Date(location.timestamp).getTime();
      const isRecent = locationAge < LOCATION_TRACKING_CONFIG.ACTIVE_LOCATION_AGE;

      return {
        success: true,
        message: 'Driver location retrieved successfully',
        data: {
          driverId,
          location,
          lastUpdated: driverData.updated_at,
          isRecent,
          locationAge
        }
      };
    } catch (error) {
      console.error('Get driver location error:', error);
      return {
        success: false,
        message: LOCATION_TRACKING_ERRORS.HISTORY_RETRIEVAL_FAILED,
        error: error instanceof Error ? error.message : 'Unknown error'
      };
    }
  }

  /**
   * Get driver location history with filtering and pagination
   */
  async getDriverLocationHistory(
    driverId: 
      string, 
      options: {
        limit?: number;
        offset?: number;
        startTime?: Date;
        endTime?: Date;
        minAccuracy?: number;
      } = {}
  ): Promise<{
    success: boolean;
    message: string;
    data?: any;
    error?: string;
  }> {
    try {
      const {
        limit = LOCATION_TRACKING_CONFIG.DEFAULT_HISTORY_LIMIT,
        offset = 0,
        startTime,
        endTime,
        minAccuracy
      } = options;

      // Validate limit
      const validatedLimit = Math.min(limit, LOCATION_TRACKING_CONFIG.MAX_HISTORY_LIMIT);
      const validatedOffset = Math.max(0, offset);

      let whereClause = ' WHERE driver_id = $1';
      const filterParams: any[] = [driverId];
      let paramIndex = 2;

      // Add time filters
      if (startTime) {
        whereClause += ` AND created_at >= $${paramIndex}`;
        filterParams.push(startTime);
        paramIndex++;
      }

      if (endTime) {
        whereClause += ` AND created_at <= $${paramIndex}`;
        filterParams.push(endTime);
        paramIndex++;
      }

      // Add accuracy filter
      if (minAccuracy !== undefined) {
        whereClause += ` AND (location->>'accuracy')::float >= $${paramIndex}`;
        filterParams.push(minAccuracy);
        paramIndex++;
      }

      const query = `
        SELECT location, created_at
        FROM driver_location_history
        ${whereClause}
        ORDER BY created_at DESC LIMIT $${paramIndex} OFFSET $${paramIndex + 1}
      `;
      const result = await pool.query(query, [...filterParams, validatedLimit, validatedOffset]);

      // Process results to add additional metadata
      const history = result.rows.map((row: { location: string; created_at: string }) => {
        const location = JSON.parse(row.location);
        const age = Date.now() - new Date(row.created_at).getTime();
        
        return {
          location,
          timestamp: row.created_at,
          age,
          isAccurate: location.accuracy ? isLocationAccurate(location.accuracy) : null
        };
      });

      // Get total count (sans LIMIT/OFFSET, avec les mêmes filtres)
      const countResult = await pool.query(
        `SELECT COUNT(*) FROM driver_location_history ${whereClause}`,
        filterParams
      );
      const total = parseInt(countResult.rows[0].count);

      return {
        success: true,
        message: 'Driver location history retrieved successfully',
        data: {
          driverId,
          history,
          pagination: {
            limit: validatedLimit,
            offset: validatedOffset,
            total
          }
        }
      };
    } catch (error) {
      console.error('Get driver location history error:', error);
      return {
        success: false,
        message: LOCATION_TRACKING_ERRORS.HISTORY_RETRIEVAL_FAILED,
        error: error instanceof Error ? error.message : 'Unknown error'
      };
    }
  }

  /**
   * Update driver availability status
   */
  async updateDriverAvailability(
    driverId: string, 
    isAvailable: boolean
  ): Promise<{
    success: boolean;
    message: string;
    data?: any;
    error?: string;
  }> {
    try {
      await pool.query(
        'UPDATE drivers SET is_available = $1, updated_at = now() WHERE id = $2',
        [isAvailable, driverId]
      );

      return {
        success: true,
        message: `Driver availability updated to ${isAvailable}`,
        data: {
          driverId,
          isAvailable,
          timestamp: new Date().toISOString()
        }
      };
    } catch (error) {
      console.error('Update driver availability error:', error);
      return {
        success: false,
        message: LOCATION_TRACKING_ERRORS.STATUS_UPDATE_FAILED,
        error: error instanceof Error ? error.message : 'Unknown error'
      };
    }
  }

  /**
   * Get driver status with comprehensive information
   */
  async getDriverStatus(driverId: string): Promise<{
    success: boolean;
    message: string;
    data?: any;
    error?: string;
  }> {
    try {
      const result = await pool.query(
        `SELECT 
          d.is_available, 
          d.is_online, 
          d.last_location, 
          d.updated_at,
          COUNT(m.id) as active_missions
        FROM drivers d
        LEFT JOIN missions m ON d.id = m.driver_id AND m.status IN ('accepted', 'in_progress')
        WHERE d.id = $1
        GROUP BY d.id`,
        [driverId]
      );

      if (result.rows.length === 0) {
        return {
          success: false,
          message: LOCATION_TRACKING_ERRORS.DRIVER_NOT_FOUND,
          error: 'Driver not found'
        };
      }

      const driverData = result.rows[0];
      const lastLocation = driverData.last_location ? JSON.parse(driverData.last_location) : null;
      
      // Calculate location age
      const locationAge = lastLocation ? Date.now() - new Date(lastLocation.timestamp).getTime() : null;
      const isRecent = locationAge ? locationAge < LOCATION_TRACKING_CONFIG.ACTIVE_LOCATION_AGE : false;

      return {
        success: true,
        message: 'Driver status retrieved successfully',
        data: {
          driverId,
          status: {
            isAvailable: driverData.is_available,
            isOnline: driverData.is_online,
            lastLocation,
            lastUpdated: driverData.updated_at,
            locationAge,
            isRecent,
            activeMissions: parseInt(driverData.active_missions || 0)
          }
        }
      };
    } catch (error) {
      console.error('Get driver status error:', error);
      return {
        success: false,
        message: LOCATION_TRACKING_ERRORS.STATUS_UPDATE_FAILED,
        error: error instanceof Error ? error.message : 'Unknown error'
      };
    }
  }

  /**
   * Get location tracking statistics
   */
  async getLocationTrackingStats(): Promise<{
    success: boolean;
    message: string;
    data?: any;
    error?: string;
  }> {
    try {
      const [driverStats, locationStats] = await Promise.all([
        pool.query(`
          SELECT 
            COUNT(*) as total_drivers,
            COUNT(CASE WHEN is_online = true THEN 1 END) as online_drivers,
            COUNT(CASE WHEN is_available = true THEN 1 END) as active_drivers
          FROM drivers
        `),
        pool.query(`
          SELECT COUNT(*) as total_updates,
                 COUNT(CASE WHEN created_at > now() - interval '1 hour' THEN 1 END) as updates_last_hour,
                 COUNT(CASE WHEN created_at > now() - interval '24 hours' THEN 1 END) as updates_last_day
          FROM driver_location_history
        `)
      ]);

      const stats = {
        totalDrivers: parseInt(driverStats.rows[0].total_drivers),
        onlineDrivers: parseInt(driverStats.rows[0].online_drivers),
        activeDrivers: parseInt(driverStats.rows[0].active_drivers),
        totalLocationUpdates: parseInt(locationStats.rows[0].total_updates),
        updatesLastHour: parseInt(locationStats.rows[0].updates_last_hour),
        updatesLastDay: parseInt(locationStats.rows[0].updates_last_day)
      };

      return {
        success: true,
        message: 'Location tracking statistics retrieved successfully',
        data: stats
      };
    } catch (error) {
      console.error('Get location tracking stats error:', error);
      return {
        success: false,
        message: 'Failed to retrieve location tracking statistics',
        error: error instanceof Error ? error.message : 'Unknown error'
      };
    }
  }

  /**
   * Clean up old location history data
   */
  async cleanupOldLocationHistory(): Promise<{
    success: boolean;
    message: string;
    data?: any;
    error?: string;
  }> {
    try {
      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - LOCATION_TRACKING_CONFIG.HISTORY_RETENTION_DAYS);

      const result = await pool.query(
        'DELETE FROM driver_location_history WHERE created_at < $1',
        [cutoffDate]
      );

      return {
        success: true,
        message: `Cleaned up ${result.rowCount} old location history records`,
        data: {
          deletedRecords: result.rowCount,
          cutoffDate: cutoffDate.toISOString(),
          retentionDays: LOCATION_TRACKING_CONFIG.HISTORY_RETENTION_DAYS
        }
      };
    } catch (error) {
      console.error('Cleanup old location history error:', error);
      return {
        success: false,
        message: 'Failed to clean up location history',
        error: error instanceof Error ? error.message : 'Unknown error'
      };
    }
  }
}

// Export singleton instance
export const locationTrackingApiService = new LocationTrackingApiService();