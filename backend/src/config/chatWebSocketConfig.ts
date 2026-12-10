export const ChatWebSocketConfig = {
  // WebSocket server configuration
  path: '/api/chat/ws',
  
  // Connection settings
  connectionTimeout: 30000, // 30 seconds
  maxConnections: 10000, // Maximum concurrent connections
  
  // Message settings
  maxMessageSize: 1024 * 1024, // 1MB
  messageQueueSize: 1000, // Maximum messages to queue per connection
  
  // Room settings
  maxRoomsPerUser: 10, // Maximum mission rooms per user
  roomIdleTimeout: 300000, // 5 minutes of inactivity before room cleanup
  
  // Authentication settings
  authTokenExpiry: 3600000, // 1 hour (in milliseconds)
  
  // Message persistence settings
  saveMessages: true,
  maxMessagesPerRoom: 1000, // Maximum messages to keep per mission
  
  // Notification settings
  sendPushNotifications: true,
  pushNotificationQueueSize: 5000,
  
  // Performance settings
  heartbeatInterval: 30000, // 30 seconds
  cleanupInterval: 300000, // 5 minutes
  
  // Development settings
  enableDebugLogging: process.env.NODE_ENV !== 'production',
  
  // Security settings
  enableRateLimiting: true,
  rateLimitWindow: 60000, // 1 minute
  rateLimitMax: 100, // Maximum messages per window
  
  // Message types
  messageTypes: {
    CHAT_MESSAGE: 'chat_message',
    TYPING_START: 'typing_start',
    TYPING_STOP: 'typing_stop',
    MESSAGE_READ: 'message_read',
    AUTH: 'auth',
    AUTH_SUCCESS: 'auth_success',
    ERROR: 'error'
  },
  
  // Event names
  events: {
    CONNECTION: 'connection',
    DISCONNECT: 'disconnect',
    MESSAGE: 'message',
    ERROR: 'error',
    AUTH_SUCCESS: 'auth_success',
    CHAT_MESSAGE: 'chat_message',
    TYPING_INDICATOR: 'typing_indicator',
    READ_RECEIPT: 'read_receipt'
  },
  
  // Room prefixes
  roomPrefixes: {
    MISSION: 'mission_',
    USER: 'user_'
  },
  
  // Status codes
  statusCodes: {
    NORMAL_CLOSURE: 1000,
    GOING_AWAY: 1001,
    PROTOCOL_ERROR: 1002,
    UNSUPPORTED_DATA: 1003,
    NO_STATUS_RECEIVED: 1005,
    ABNORMAL_CLOSURE: 1006,
    INVALID_FRAME_PAYLOAD_DATA: 1007,
    POLICY_VIOLATION: 1008,
    MESSAGE_TOO_BIG: 1009,
    MISSING_MANDATORY_EXTENSION: 1010,
    INTERNAL_ERROR: 1011,
    SERVICE_RESTART: 1012,
    TRY_AGAIN_LATER: 1013,
    TLS_HANDSHAKE: 1015,
    RATE_LIMIT_EXCEEDED: 1008
  }
};

export default ChatWebSocketConfig;
