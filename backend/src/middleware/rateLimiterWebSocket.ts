import { Request } from 'express';
import { WebSocket } from 'ws';
import { ChatWebSocketConfig } from '../config/chatWebSocketConfig';

interface RateLimitData {
  count: number;
  resetTime: number;
}

interface RateLimitStore {
  [userId: string]: RateLimitData;
}

export class WebSocketRateLimiter {
  private store: RateLimitStore = {};
  private cleanupInterval: NodeJS.Timeout;
  private config = ChatWebSocketConfig;

  constructor() {
    // Start cleanup interval
    this.cleanupInterval = setInterval(() => {
      this.cleanupExpiredEntries();
    }, 60000); // Clean up every minute
  }

  /**
   * Check if a user is rate limited
   */
  public isRateLimited(userId: string): boolean {
    const now = Date.now();
    const data = this.store[userId];
    
    // If no entry or entry expired, create new one
    if (!data || now > data.resetTime) {
      this.store[userId] = {
        count: 1,
        resetTime: now + this.config.rateLimitWindow
      };
      return false;
    }
    
    // Check if limit exceeded
    if (data.count >= this.config.rateLimitMax) {
      return true;
    }
    
    // Increment count
    data.count++;
    return false;
  }

  /**
   * Get remaining messages for a user
   */
  public getRemainingMessages(userId: string): number {
    const data = this.store[userId];
    if (!data) {
      return this.config.rateLimitMax;
    }
    
    return Math.max(0, this.config.rateLimitMax - data.count);
  }

  /**
   * Get reset time for a user
   */
  public getResetTime(userId: string): number | null {
    const data = this.store[userId];
    return data ? data.resetTime : null;
  }

  /**
   * Reset rate limit for a user (admin function)
   */
  public resetRateLimit(userId: string): void {
    this.store[userId] = {
      count: 0,
      resetTime: Date.now() + this.config.rateLimitWindow
    };
  }

  /**
   * Clean up expired entries
   */
  private cleanupExpiredEntries(): void {
    const now = Date.now();
    
    for (const userId in this.store) {
      if (this.store[userId].resetTime < now) {
        delete this.store[userId];
      }
    }
  }

  /**
   * Shutdown the rate limiter
   */
  public shutdown(): void {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
    }
    this.store = {};
  }
}

// Create global instance
const rateLimiter = new WebSocketRateLimiter();

/**
 * WebSocket rate limiting middleware
 */
export const rateLimitWebSocket = (ws: WebSocket, req: Request, next: () => void) => {
  // Extract user ID from request or WebSocket
  const userId = getUserIdFromRequest(req) || getUserIdFromWebSocket(ws);
  
  if (!userId) {
    ws.close(ChatWebSocketConfig.statusCodes.POLICY_VIOLATION, 'User ID required');
    return;
  }
  
  // Check rate limit
  if (rateLimiter.isRateLimited(userId)) {
    const remaining = rateLimiter.getRemainingMessages(userId);
    const resetTime = rateLimiter.getResetTime(userId);
    
    // Send rate limit exceeded message
    ws.send(JSON.stringify({
      type: 'error',
      code: 'RATE_LIMIT_EXCEEDED',
      message: 'Message rate limit exceeded',
      remaining,
      resetTime
    }));
    
    ws.close(ChatWebSocketConfig.statusCodes.RATE_LIMIT_EXCEEDED, 'Rate limit exceeded');
    return;
  }
  
  // If not rate limited, continue
  next();
};

/**
 * Get user ID from request
 */
function getUserIdFromRequest(req: Request): string | null {
  // Extract from query parameters
  if (req.url?.includes('userId=')) {
    const url = new URL(req.url, `http://${req.headers.host}`);
    return url.searchParams.get('userId');
  }
  
  // Extract from headers
  const authHeader = req.headers.authorization;
  if (authHeader) {
    // In a real implementation, you would decode the JWT here
    // For now, extract a simple token
    const token = authHeader.replace('Bearer ', '');
    return token.split('-')[0]; // Simple extraction for demo
  }
  
  return null;
}

/**
 * Get user ID from WebSocket (if already authenticated)
 */
function getUserIdFromWebSocket(ws: WebSocket): string | null {
  // In a real implementation, you would store user ID on the WebSocket connection
  // during authentication
  return (ws as any).userId || null;
}

export default rateLimiter;