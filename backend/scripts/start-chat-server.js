#!/usr/bin/env node

import { spawn } from 'child_process';
import { WebSocketServer } from 'ws';
import { createServer } from 'http';
import { ChatWebSocketService } from '../services/chatWebSocket';
import { LocationTrackingService } from '../services/locationTracking';
import { ChatRoomManager } from '../utils/chatRoomManager';
import { rateLimitWebSocket } from '../middleware/rateLimiterWebSocket';
import { authenticateWebSocket } from '../middleware/websocketAuth';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

console.log('🚀 Starting chat server...');

// Create HTTP server
const server = createServer();

// Initialize services
const locationTrackingService = new LocationTrackingService();
const chatRoomManager = new ChatRoomManager();
const chatWebSocketService = new ChatWebSocketService(server, locationTrackingService);

// WebSocket server for chat
const wss = new WebSocketServer({ 
  server, 
  path: '/api/chat/ws',
  verifyClient: (info, cb) => {
    // Extract token from query
    const url = new URL(info.req.url, `http://${info.req.headers.host}`);
    const token = url.searchParams.get('token');
    
    if (!token) {
      cb(false, 401, 'Authentication token required');
      return;
    }
    
    // Verify token (simplified for demo)
    if (token === 'test-token') {
      cb(true);
    } else {
      cb(false, 401, 'Invalid token');
    }
  }
});

// WebSocket connection handler
wss.on('connection', (ws, req) => {
  console.log('New WebSocket connection');
  
  let userId = null;
  let userType = null;
  let missionId = null;
  
  ws.on('message', (data) => {
    try {
      const message = JSON.parse(data.toString());
      
      // Handle authentication
      if (message.type === 'auth') {
        userId = message.userId;
        userType = message.userType;
        missionId = message.missionId;
        
        // Add to room
        chatRoomManager.addUserToRoom(userId, userType, missionId, ws);
        
        // Send auth success
        ws.send(JSON.stringify({
          type: 'auth_success',
          userId
        }));
        
        console.log(`User ${userId} (${userType}) joined mission ${missionId}`);
      }
      
      // Handle chat messages
      if (message.type === 'chat_message' && userId && userType && missionId) {
        // Check rate limit
        if (chatRoomManager['rateLimiter']?.isRateLimited(userId)) {
          ws.send(JSON.stringify({
            type: 'error',
            code: 'RATE_LIMIT_EXCEEDED',
            message: 'Message rate limit exceeded'
          }));
          return;
        }
        
        // Add message to room
        chatRoomManager.addMessageToRoom(`mission_${missionId}`, {
          ...message,
          timestamp: new Date()
        });
        
        // Broadcast to room
        chatRoomManager.broadcastToRoom(`mission_${missionId}`, {
          ...message,
          timestamp: new Date()
        }, userId);
        
        console.log(`Message from ${userId}: ${message.content}`);
      }
      
      // Handle typing indicators
      if (message.type === 'typing_start' || message.type === 'typing_stop') {
        if (userId && userType && missionId) {
          chatRoomManager.broadcastToRoom(`mission_${missionId}`, {
            ...message,
            userId,
            userType,
            timestamp: new Date()
          }, userId);
        }
      }
      
      // Handle read receipts
      if (message.type === 'message_read' && userId && userType && missionId) {
        chatRoomManager.broadcastToRoom(`mission_${missionId}`, {
          ...message,
          readerId: userId,
          readerType: userType,
          timestamp: new Date()
        }, userId);
      }
      
    } catch (error) {
      console.error('Error handling message:', error);
      ws.send(JSON.stringify({ error: 'Message processing failed' }));
    }
  });
  
  ws.on('close', () => {
    console.log('WebSocket connection closed');
    
    // Remove from room
    if (userId && missionId) {
      chatRoomManager.removeUserFromRoom(userId);
    }
  });
  
  ws.on('error', (error) => {
    console.error('WebSocket error:', error);
  });
});

// Health check endpoint
server.on('request', (req, res) => {
  if (req.url === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ 
      status: 'ok', 
      timestamp: new Date().toISOString(),
      websocket: 'active',
      rooms: chatRoomManager.getRoomStats()
    }));
  }
});

// Start server
const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
  console.log(`🚀 Chat server running on http://localhost:${PORT}`);
  console.log(`📡 WebSocket server running on ws://localhost:${PORT}/api/chat/ws`);
  
  // Print room stats every 30 seconds
  setInterval(() => {
    const stats = chatRoomManager.getRoomStats();
    console.log(`📊 Active rooms: ${stats.totalRooms}, Active users: ${stats.totalUsers}`);
  }, 30000);
  
  // Handle graceful shutdown
  process.on('SIGTERM', () => {
    console.log('Received SIGTERM, shutting down gracefully...');
    
    // Close WebSocket connections
    wss.clients.forEach((client) => {
      client.close();
    });
    
    // Close HTTP server
    server.close(() => {
      console.log('Server closed');
      
      // Clean up services
      chatRoomManager.shutdown();
      chatWebSocketService.shutdown();
      
      process.exit(0);
    });
  });
});

// Handle unhandled promise rejections
process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
});

// Handle uncaught exceptions
process.on('uncaughtException', (error) => {
  console.error('Uncaught Exception:', error);
  process.exit(1);
});