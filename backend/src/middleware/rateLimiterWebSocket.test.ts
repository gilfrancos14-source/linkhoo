import { describe, it, expect, beforeEach, afterEach, vi, type Mock } from 'vitest';
import rateLimiter, { rateLimitWebSocket, WebSocketRateLimiter } from './rateLimiterWebSocket';

type MockWebSocket = any;
type MockRequest = { url?: string; headers?: Record<string, string> };

describe('WebSocketRateLimiter', () => {
  let rateLimiter: WebSocketRateLimiter;

  beforeEach(() => {
    rateLimiter = new WebSocketRateLimiter();
  });

  afterEach(() => {
    rateLimiter.shutdown();
  });

  describe('Rate limiting', () => {
    it('should allow messages within rate limit', () => {
      const userId = 'test-user';
      
      // Send messages up to the rate limit — all allowed
      for (let i = 0; i < 100; i++) {
        expect(rateLimiter.isRateLimited(userId)).toBe(false);
      }
      
      // Next message exceeds the limit
      expect(rateLimiter.isRateLimited(userId)).toBe(true);
    });

    it('should rate limit after exceeding limit', () => {
      const userId = 'test-user';
      
      // Send messages up to the limit
      for (let i = 0; i < 100; i++) {
        rateLimiter.isRateLimited(userId);
      }
      
      // Next message should be rate limited
      expect(rateLimiter.isRateLimited(userId)).toBe(true);
    });

    it('should reset rate limit after window expires', () => {
      const userId = 'test-user';
      
      // Mock time to simulate window expiration
      const originalDateNow = Date.now;
      Date.now = vi.fn(() => 1000000);
      
      // Send messages up to the limit
      for (let i = 0; i < 100; i++) {
        rateLimiter.isRateLimited(userId);
      }
      
      // Next message should be rate limited
      expect(rateLimiter.isRateLimited(userId)).toBe(true);
      
      // Advance time beyond window
      Date.now = vi.fn(() => 1000000 + 60001); // 1 minute + 1ms later
      
      // Now message should be allowed (new window)
      expect(rateLimiter.isRateLimited(userId)).toBe(false);
      
      // Restore original Date.now
      Date.now = originalDateNow;
    });

    it('should handle multiple users independently', () => {
      const user1 = 'user1';
      const user2 = 'user2';
      
      // Send messages for user1 up to limit
      for (let i = 0; i < 100; i++) {
        rateLimiter.isRateLimited(user1);
      }
      
      // User1 should be rate limited
      expect(rateLimiter.isRateLimited(user1)).toBe(true);
      
      // User2 should not be affected
      expect(rateLimiter.isRateLimited(user2)).toBe(false);
      
      // Send messages for user2 up to limit
      for (let i = 0; i < 100; i++) {
        rateLimiter.isRateLimited(user2);
      }
      
      // User2 should now be rate limited
      expect(rateLimiter.isRateLimited(user2)).toBe(true);
    });
  });

  describe('Remaining messages', () => {
    it('should return correct remaining messages', () => {
      const userId = 'test-user';
      
      // Initially should have full limit available
      expect(rateLimiter.getRemainingMessages(userId)).toBe(100);
      
      // Send some messages
      for (let i = 0; i < 50; i++) {
        rateLimiter.isRateLimited(userId);
      }
      
      // Should have 50 remaining
      expect(rateLimiter.getRemainingMessages(userId)).toBe(50);
    });

    it('should return 0 when rate limited', () => {
      const userId = 'test-user';
      
      // Send messages up to limit
      for (let i = 0; i < 100; i++) {
        rateLimiter.isRateLimited(userId);
      }
      
      // Should be rate limited
      expect(rateLimiter.isRateLimited(userId)).toBe(true);
      
      // Should have 0 remaining
      expect(rateLimiter.getRemainingMessages(userId)).toBe(0);
    });
  });

  describe('Reset time', () => {
    it('should return reset time for user', () => {
      const userId = 'test-user';
      
      // Initially should have no reset time
      expect(rateLimiter.getResetTime(userId)).toBeNull();
      
      // Send a message to create entry
      rateLimiter.isRateLimited(userId);
      
      // Should have reset time
      const resetTime = rateLimiter.getResetTime(userId);
      expect(resetTime).toBeGreaterThan(Date.now());
    });

    it('should return null for users with no entry', () => {
      const userId = 'non-existent-user';
      
      expect(rateLimiter.getResetTime(userId)).toBeNull();
    });
  });

  describe('Manual reset', () => {
    it('should allow manual rate limit reset', () => {
      const userId = 'test-user';
      
      // Send messages up to limit
      for (let i = 0; i < 100; i++) {
        rateLimiter.isRateLimited(userId);
      }
      
      // Should be rate limited
      expect(rateLimiter.isRateLimited(userId)).toBe(true);
      
      // Reset rate limit
      rateLimiter.resetRateLimit(userId);
      
      // Should no longer be rate limited and have full allowance again
      expect(rateLimiter.isRateLimited(userId)).toBe(false);
      expect(rateLimiter.getRemainingMessages(userId)).toBe(99); // one message consumed the reset slot
    });
  });

  describe('Cleanup', () => {
    it('should clean up expired entries', () => {
      const userId = 'test-user';
      
      // Mock time to simulate window expiration
      const originalDateNow = Date.now;
      Date.now = vi.fn(() => 1000000);
      
      // Send a message to create entry
      rateLimiter.isRateLimited(userId);
      
      // Advance time beyond window
      Date.now = vi.fn(() => 1000000 + 60001); // 1 minute + 1ms later
      
      // Manually trigger cleanup
      rateLimiter['cleanupExpiredEntries']();
      
      // Should have no reset time (entry expired)
      expect(rateLimiter.getResetTime(userId)).toBeNull();
      
      // Restore original Date.now
      Date.now = originalDateNow;
    });
  });
});

describe('rateLimitWebSocket middleware', () => {
  let mockWs: MockWebSocket;
  let mockReq: MockRequest;
  let next: Mock;

  beforeEach(() => {
    mockWs = {
      close: vi.fn(),
      send: vi.fn(),
      readyState: 1, // OPEN
    } as any;
    
    mockReq = {
      url: '?userId=test-user&token=test-token',
      headers: {
        authorization: 'Bearer test-token'
      }
    };
    
    next = vi.fn();
    
    // Clear rate limiter state for this test
    rateLimiter.resetRateLimit('test-user');
  });

  afterEach(() => {
    rateLimiter.shutdown();
  });

  describe('Rate limiting middleware', () => {
    it('should allow requests within rate limit', () => {
      // Send some messages but not up to limit
      for (let i = 0; i < 50; i++) {
        rateLimiter.isRateLimited('test-user');
      }
      
      rateLimitWebSocket(mockWs, mockReq as any, next);
      
      expect(next).toHaveBeenCalled();
      expect(mockWs.close).not.toHaveBeenCalled();
      expect(mockWs.send).not.toHaveBeenCalled();
    });

    it('should rate limit requests that exceed limit', () => {
      // Send messages up to limit
      for (let i = 0; i < 100; i++) {
        rateLimiter.isRateLimited('test-user');
      }
      
      rateLimitWebSocket(mockWs, mockReq as any, next);
      
      expect(next).not.toHaveBeenCalled();
      expect(mockWs.close).toHaveBeenCalledWith(1008, 'Rate limit exceeded');
      expect(mockWs.send).toHaveBeenCalled();
      const sentPayload = JSON.parse(mockWs.send.mock.calls[0][0]);
      expect(sentPayload.type).toBe('error');
      expect(sentPayload.code).toBe('RATE_LIMIT_EXCEEDED');
      expect(sentPayload.message).toBe('Message rate limit exceeded');
      expect(sentPayload.remaining).toBe(0);
      expect(sentPayload.resetTime).toEqual(expect.any(Number));
    });

    it('should close connection if no user ID', () => {
      mockReq.url = '';
      mockReq.headers = {};
      
      rateLimitWebSocket(mockWs, mockReq as any, next);
      
      expect(next).not.toHaveBeenCalled();
      expect(mockWs.close).toHaveBeenCalledWith(1008, 'User ID required');
    });

    it('should extract user ID from query parameters', () => {
      mockReq.url = '?userId=query-user';
      
      rateLimitWebSocket(mockWs, mockReq as any, next);
      
      expect(rateLimiter.isRateLimited('query-user')).toBe(false);
    });

    it('should extract user ID from authorization header', () => {
      mockReq.url = '';
      mockReq.headers = {
        authorization: 'Bearer header-user-token'
      };
      
      rateLimitWebSocket(mockWs, mockReq as any, next);
      
      // Bearer token prefix is used as user identifier in the test mock
      expect(rateLimiter.isRateLimited('header')).toBe(false);
    });
  });
});