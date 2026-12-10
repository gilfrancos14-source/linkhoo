import { describe, it, expect, beforeEach, afterEach, vi, type Mock } from 'vitest';
import { verify, decode } from 'jsonwebtoken';
import { authenticateWebSocket, AuthenticatedWebSocket } from './websocketAuth';


// Mock dependencies
vi.mock('jsonwebtoken', () => ({
  verify: vi.fn(),
  decode: vi.fn(),
}));
vi.mock('../utils/jwt');

type MockWebSocket = any;
type MockRequest = { url: string; headers: Record<string, string> };

/** `verify` est mocké sans implémentation : on assouplit le type de retour. */
const mockVerify = (payload: unknown): void => {
  vi.mocked(verify).mockReturnValue(payload as any);
};

describe('WebSocket Authentication Middleware', () => {
  let mockWs: AuthenticatedWebSocket;
  let mockReq: MockRequest;
  let next: Mock;

  beforeEach(() => {
    mockWs = {
      close: vi.fn(),
    } as unknown as AuthenticatedWebSocket;
    
    mockReq = {
      url: '?token=test-token&missionId=test-mission',
      headers: {
        authorization: 'Bearer test-token'
      }
    };
    
    next = vi.fn();
    process.env.ADMIN_JWT_SECRET = 'test-secret';
    process.env.DRIVER_JWT_SECRET = 'driver-secret-test';

    // Reset mocks
    vi.clearAllMocks();
    vi.mocked(verify).mockReset();
    vi.mocked(decode).mockReset();
    mockVerify({
      id: 'test-user',
      role: 'client'
    });
    vi.mocked(decode).mockReturnValue({
      id: 'test-user',
      role: 'client'
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('Token extraction', () => {
    it('should extract token from query parameters', async () => {
      mockReq.url = '?token=query-token';
      
      const { verify } = await import('jsonwebtoken');
      mockVerify({
        id: 'query-user',
        role: 'client'
      });
      
      authenticateWebSocket(mockReq as any, mockWs, next);
      
      expect(verify).toHaveBeenCalledWith('query-token', expect.any(String));
      expect(mockWs.userId).toBe('query-user');
      expect(mockWs.userType).toBe('client');
    });

    it('should extract token from authorization header', async () => {
      mockReq.url = '';
      mockReq.headers = {
        authorization: 'Bearer header-token'
      };
      
      const { verify } = await import('jsonwebtoken');
      mockVerify({
        id: 'header-user',
        role: 'client'
      });
      
      authenticateWebSocket(mockReq as any, mockWs, next);
      
      expect(verify).toHaveBeenCalledWith('header-token', expect.any(String));
      expect(mockWs.userId).toBe('header-user');
      expect(mockWs.userType).toBe('client');
    });

    it('should prioritize query parameter over header', async () => {
      mockReq.url = '?token=query-token';
      mockReq.headers = {
        authorization: 'Bearer header-token'
      };
      
      const { verify } = await import('jsonwebtoken');
      mockVerify({
        id: 'query-priority-user',
        role: 'client'
      });
      
      authenticateWebSocket(mockReq as any, mockWs, next);
      
      expect(verify).toHaveBeenCalledWith('query-token', expect.any(String));
      expect(verify).not.toHaveBeenCalledWith('header-token', expect.any(String));
      expect(mockWs.userId).toBe('query-priority-user');
    });
  });

  describe('Mission ID extraction', () => {
    it('should extract mission ID from query parameters', async () => {
      mockReq.url = '?token=test-token&missionId=test-mission';
      
      const { verify } = await import('jsonwebtoken');
      mockVerify({
        id: 'test-user',
        role: 'client'
      });
      
      authenticateWebSocket(mockReq as any, mockWs, next);
      
      expect(mockWs.missionId).toBe('test-mission');
    });

    it('should not set mission ID if not provided', async () => {
      mockReq.url = '?token=test-token';
      
      const { verify } = await import('jsonwebtoken');
      mockVerify({
        id: 'test-user',
        role: 'client'
      });
      
      authenticateWebSocket(mockReq as any, mockWs, next);
      
      expect(mockWs.missionId).toBeUndefined();
    });
  });

  describe('Authentication', () => {
    it('should authenticate valid token', async () => {
      const { verify } = await import('jsonwebtoken');
      mockVerify({
        id: 'test-user',
        role: 'client'
      });
      
      authenticateWebSocket(mockReq as any, mockWs, next);
      
      expect(mockWs.userId).toBe('test-user');
      expect(mockWs.userType).toBe('client');
      expect(next).toHaveBeenCalled();
      expect(mockWs.close).not.toHaveBeenCalled();
    });

    it('should authenticate driver token', async () => {
      const { verify } = await import('jsonwebtoken');
      mockVerify({
        id: 'test-driver',
        role: 'driver'
      });
      vi.mocked(decode).mockReturnValue({
        id: 'test-driver',
        role: 'driver'
      });
      
      authenticateWebSocket(mockReq as any, mockWs, next);
      
      expect(mockWs.userId).toBe('test-driver');
      expect(mockWs.userType).toBe('driver');
      expect(next).toHaveBeenCalled();
      expect(mockWs.close).not.toHaveBeenCalled();
      // Chauffeur -> secret dédié DRIVER_JWT_SECRET
      expect(verify).toHaveBeenCalledWith('test-token', 'driver-secret-test');
    });

    it('should close connection for invalid token', async () => {
      const { verify } = await import('jsonwebtoken');
      vi.mocked(verify).mockImplementation(() => {
        throw new Error('Invalid token');
      });
      
      authenticateWebSocket(mockReq as any, mockWs, next);
      
      expect(mockWs.close).toHaveBeenCalledWith(1008, 'Invalid authentication token');
      expect(next).not.toHaveBeenCalled();
    });

    it('should close connection for missing token', () => {
      mockReq.url = '';
      mockReq.headers = {};
      
      authenticateWebSocket(mockReq as any, mockWs, next);
      
      expect(mockWs.close).toHaveBeenCalledWith(1008, 'Authentication token required');
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe('Error handling', () => {
    it('should handle JWT verification errors', async () => {
      const { verify } = await import('jsonwebtoken');
      vi.mocked(verify).mockImplementation(() => {
        throw new Error('JWT verification failed');
      });
      
      authenticateWebSocket(mockReq as any, mockWs, next);
      
      expect(mockWs.close).toHaveBeenCalledWith(1008, 'Invalid authentication token');
      expect(next).not.toHaveBeenCalled();
    });

    it('should handle malformed tokens', async () => {
      const { verify } = await import('jsonwebtoken');
      mockVerify({
        // Missing required fields
      });
      
      authenticateWebSocket(mockReq as any, mockWs, next);
      
      expect(mockWs.userId).toBeUndefined();
      expect(mockWs.userType).toBeUndefined();
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe('Secret configuration', () => {
    it('should reject connections when ADMIN_JWT_SECRET is not set (no fallback secret)', async () => {
      delete process.env.ADMIN_JWT_SECRET;
      const { verify } = await import('jsonwebtoken');

      authenticateWebSocket(mockReq as any, mockWs, next);

      expect(verify).not.toHaveBeenCalled();
      expect(mockWs.close).toHaveBeenCalledWith(1008, 'Server authentication misconfigured');
      expect(next).not.toHaveBeenCalled();
    });

    it('should use ADMIN_JWT_SECRET when set', async () => {
      // Mock process.env
      process.env.ADMIN_JWT_SECRET = 'custom-secret';
      
      const { verify } = await import('jsonwebtoken');
      mockVerify({
        id: 'test-user',
        role: 'client'
      });
      
      authenticateWebSocket(mockReq as any, mockWs, next);
      
      expect(verify).toHaveBeenCalledWith(
        'test-token',
        'custom-secret'
      );
    });

    it('should use DRIVER_JWT_SECRET for driver tokens', async () => {
      process.env.DRIVER_JWT_SECRET = 'custom-driver-secret';
      vi.mocked(decode).mockReturnValue({
        id: 'test-driver',
        role: 'driver'
      });
      mockVerify({
        id: 'test-driver',
        role: 'driver'
      });

      authenticateWebSocket(mockReq as any, mockWs, next);

      expect(verify).toHaveBeenCalledWith('test-token', 'custom-driver-secret');
      expect(mockWs.userId).toBe('test-driver');
      expect(mockWs.userType).toBe('driver');
      expect(next).toHaveBeenCalled();
    });
  });
});
