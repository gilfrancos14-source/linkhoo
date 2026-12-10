/**
 * Configuration for the Location Tracking System
 */

export const LOCATION_TRACKING_CONFIG = {
  // Location update interval in milliseconds
  UPDATE_INTERVAL: 30000, // 30 seconds
  
  // How long to keep location history in days
  HISTORY_RETENTION_DAYS: 30,
  
  // Maximum number of location history records to return
  MAX_HISTORY_LIMIT: 1000,
  
  // Default number of location history records to return
  DEFAULT_HISTORY_LIMIT: 50,
  
  // Maximum age of location data to consider as "active" in milliseconds
  ACTIVE_LOCATION_AGE: 60000, // 1 minute
  
  // Geofence radius in meters for considering a driver at a location
  GEOFENCE_RADIUS: 50, // 50 meters
  
  // Accuracy threshold in meters for considering location data reliable
  ACCURACY_THRESHOLD: 100, // 100 meters
  
  // Speed threshold in km/h for considering a driver as moving
  SPEED_THRESHOLD: 5, // 5 km/h
  
  // Batch size for bulk operations
  BATCH_SIZE: 100,
  
  // Cache configuration
  CACHE: {
    // Time to cache driver locations in milliseconds
    DRIVER_LOCATION_CACHE_TTL: 5000, // 5 seconds
    
    // Maximum number of driver locations to cache
    MAX_CACHED_LOCATIONS: 1000
  },
  
  // WebSocket configuration (if needed in the future)
  WEBSOCKET: {
    // Enable WebSocket for real-time location updates
    ENABLED: false,
    
    // WebSocket port
    PORT: 8080,
    
    // WebSocket path
    PATH: '/location-updates'
  }
};

export const LOCATION_TRACKING_ERRORS = {
  DRIVER_NOT_FOUND: 'Driver not found',
  INVALID_LOCATION: 'Invalid location data',
  INVALID_COORDINATES: 'Invalid coordinates',
  LOCATION_UPDATE_FAILED: 'Failed to update driver location',
  HISTORY_RETRIEVAL_FAILED: 'Failed to retrieve location history',
  STATUS_UPDATE_FAILED: 'Failed to update driver status',
  INVALID_REQUEST: 'Invalid request parameters'
};

export const LOCATION_TRACKING_EVENTS = {
  LOCATION_UPDATED: 'location.updated',
  DRIVER_ONLINE: 'driver.online',
  DRIVER_OFFLINE: 'driver.offline',
  DRIVER_AVAILABLE: 'driver.available',
  DRIVER_UNAVAILABLE: 'driver.unavailable',
  DRIVER_PICKUP: 'driver.pickup',
  DRIVER_DROPOFF: 'driver.dropoff'
};

/**
 * Utility functions for location tracking
 */

export const distanceBetween = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
  // Calculate distance between two points using Haversine formula
  const R = 6371e3; // Earth's radius in meters
  const φ1 = lat1 * Math.PI/180;
  const φ2 = lat2 * Math.PI/180;
  const Δφ = (lat2-lat1) * Math.PI/180;
  const Δλ = (lon2-lon1) * Math.PI/180;

  const a = Math.sin(Δφ/2) * Math.sin(Δφ/2) +
            Math.cos(φ1) * Math.cos(φ2) *
            Math.sin(Δλ/2) * Math.sin(Δλ/2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));

  return R * c;
};

export const isLocationValid = (latitude: number, longitude: number): boolean => {
  // Check if coordinates are within valid ranges
  return latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180;
};

export const isLocationAccurate = (accuracy: number, threshold: number = LOCATION_TRACKING_CONFIG.ACCURACY_THRESHOLD): boolean => {
  // Check if location accuracy is within acceptable threshold
  return accuracy <= threshold;
};

export const isDriverMoving = (speed: number, threshold: number = LOCATION_TRACKING_CONFIG.SPEED_THRESHOLD): boolean => {
  // Check if driver is moving based on speed
  return speed >= threshold;
};

export const formatLocationData = (data: any): any => {
  // Format location data for consistent output
  return {
    latitude: parseFloat(data.latitude),
    longitude: parseFloat(data.longitude),
    accuracy: data.accuracy ? parseFloat(data.accuracy) : null,
    speed: data.speed ? parseFloat(data.speed) : null,
    timestamp: data.timestamp || new Date().toISOString()
  };
};

export const createLocationUpdatePayload = (driverId: string, location: any): any => {
  // Create a standardized payload for location updates
  return {
    driverId,
    location: formatLocationData(location),
    timestamp: new Date().toISOString(),
    event: LOCATION_TRACKING_EVENTS.LOCATION_UPDATED
  };
};