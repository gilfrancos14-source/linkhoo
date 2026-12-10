/**
 * Configuration for the WebSocket server
 */
export const WEBSOCKET_CONFIG = {
  // WebSocket server path
  PATH: '/api/ws',
  
  // Heartbeat interval in milliseconds
  HEARTBEAT_INTERVAL: 30000,
  
  // Location update interval in milliseconds
  LOCATION_UPDATE_INTERVAL: 5000,
  
  // Maximum number of connections per IP
  MAX_CONNECTIONS_PER_IP: 100,
  
  // WebSocket message size limit in bytes
  MAX_MESSAGE_SIZE: 1024 * 1024, // 1MB
  
  // Connection timeout in milliseconds
  CONNECTION_TIMEOUT: 60000,
  
  // Reconnection interval in milliseconds
  RECONNECT_INTERVAL: 5000,
  
  // Maximum number of reconnection attempts
  MAX_RECONNECT_ATTEMPTS: 5,
  
  // Enable compression
  COMPRESSION: true,
  
  // Enable per-message deflate
  PERMESSAGE_DEFLATE: true,
  
  // Enable validation of messages
  VALIDATE_MESSAGES: true,
  
  // Enable logging
  ENABLE_LOGGING: process.env.NODE_ENV !== 'production',
  
  // Enable authentication
  ENABLE_AUTHENTICATION: true,
  
  // Enable rate limiting
  ENABLE_RATE_LIMITING: true,
  
  // Rate limit window in milliseconds
  RATE_LIMIT_WINDOW: 60000,
  
  // Rate limit max requests per window
  RATE_LIMIT_MAX: 100,
  
  // Enable CORS
  ENABLE_CORS: true,
  
  // CORS origins
  CORS_ORIGINS: process.env.CORS_ORIGINS?.split(',') || ['*'],
  
  // Enable secure WebSocket (wss://)
  ENABLE_SECURE: process.env.NODE_ENV === 'production',
};

/**
 * Location tracking configuration
 */
export const LOCATION_TRACKING_CONFIG = {
  // Enable location tracking
  ENABLE_TRACKING: true,
  
  // Location update interval in milliseconds
  UPDATE_INTERVAL: 5000,
  
  // Location accuracy threshold in meters
  ACCURACY_THRESHOLD: 100,
  
  // Maximum age of location data in milliseconds
  MAX_LOCATION_AGE: 30000,
  
  // Enable location validation
  ENABLE_VALIDATION: true,
  
  // Enable location history
  ENABLE_HISTORY: true,
  
  // Maximum number of location points to keep
  MAX_HISTORY_POINTS: 100,
  
  // Enable location compression
  ENABLE_COMPRESSION: true,
  
  // Enable location caching
  ENABLE_CACHING: true,
  
  // Cache expiration time in milliseconds
  CACHE_EXPIRATION: 60000,
};

/**
 * Mission tracking configuration
 */
export const MISSION_TRACKING_CONFIG = {
  // Enable mission tracking
  ENABLE_TRACKING: true,
  
  // Mission status update interval in milliseconds
  STATUS_UPDATE_INTERVAL: 1000,
  
  // Enable mission validation
  ENABLE_VALIDATION: true,
  
  // Enable mission history
  ENABLE_HISTORY: true,
  
  // Maximum number of mission points to keep
  MAX_HISTORY_POINTS: 1000,
  
  // Enable mission notifications
  ENABLE_NOTIFICATIONS: true,
  
  // Notification types
  NOTIFICATION_TYPES: [
    'mission_accepted',
    'mission_started',
    'mission_completed',
    'location_update',
  ],
};

/**
 * WebSocket event types
 */
export const WS_EVENT_TYPES = {
  // Client events
  CLIENT_TRACK_DRIVER: 'track_driver',
  CLIENT_STOP_TRACKING: 'stop_tracking',
  CLIENT_REQUEST_LOCATION: 'request_location',
  
  // Driver events
  DRIVER_LOCATION_UPDATE: 'location_update',
  DRIVER_STATUS_UPDATE: 'status_update',
  DRIVER_MISSION_UPDATE: 'mission_update',
  
  // Server events
  SERVER_LOCATION_UPDATE: 'location_update',
  SERVER_STATUS_UPDATE: 'status_update',
  SERVER_ERROR: 'error',
  SERVER_CONNECTED: 'connected',
  SERVER_DISCONNECTED: 'disconnected',
};

/**
 * WebSocket message validation schema
 */
export const WS_MESSAGE_SCHEMA = {
  // Location update message
  location_update: {
    type: 'object',
    properties: {
      type: { type: 'string', enum: ['location_update'] },
      location: {
        type: 'object',
        properties: {
          latitude: { type: 'number', min: -90, max: 90 },
          longitude: { type: 'number', min: -180, max: 180 },
          accuracy: { type: 'number', min: 0 },
          speed: { type: 'number', min: 0 },
          timestamp: { type: 'string', format: 'date-time' },
        },
        required: ['latitude', 'longitude', 'timestamp'],
      },
    },
    required: ['type', 'location'],
  },
  
  // Track driver message
  track_driver: {
    type: 'object',
    properties: {
      type: { type: 'string', enum: ['track_driver'] },
      driverId: { type: 'string' },
    },
    required: ['type', 'driverId'],
  },
  
  // Stop tracking message
  stop_tracking: {
    type: 'object',
    properties: {
      type: { type: 'string', enum: ['stop_tracking'] },
      driverId: { type: 'string' },
    },
    required: ['type', 'driverId'],
  },
  
  // Mission status update message
  mission_status_update: {
    type: 'object',
    properties: {
      type: { type: 'string', enum: ['mission_status_update'] },
      missionId: { type: 'string' },
      status: { type: 'string', enum: ['pending', 'accepted', 'in_progress', 'completed'] },
      clientId: { type: 'string' },
    },
    required: ['type', 'missionId', 'status', 'clientId'],
  },
};

/**
 * Error codes
 */
export const WS_ERROR_CODES = {
  INVALID_MESSAGE: 4001,
  INVALID_DATA: 4002,
  UNAUTHORIZED: 4003,
  FORBIDDEN: 4004,
  NOT_FOUND: 4005,
  INTERNAL_ERROR: 5000,
  TIMEOUT: 4006,
  TOO_MANY_CONNECTIONS: 4007,
  RATE_LIMITED: 4008,
};

/**
 * Default error messages
 */
export const WS_ERROR_MESSAGES = {
  [WS_ERROR_CODES.INVALID_MESSAGE]: 'Invalid message format',
  [WS_ERROR_CODES.INVALID_DATA]: 'Invalid data format',
  [WS_ERROR_CODES.UNAUTHORIZED]: 'Unauthorized access',
  [WS_ERROR_CODES.FORBIDDEN]: 'Access forbidden',
  [WS_ERROR_CODES.NOT_FOUND]: 'Resource not found',
  [WS_ERROR_CODES.INTERNAL_ERROR]: 'Internal server error',
  [WS_ERROR_CODES.TIMEOUT]: 'Connection timeout',
  [WS_ERROR_CODES.TOO_MANY_CONNECTIONS]: 'Too many connections',
  [WS_ERROR_CODES.RATE_LIMITED]: 'Rate limit exceeded',
};