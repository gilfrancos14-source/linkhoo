import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ChatWebSocketService } from './chatWebSocket';
import { WebSocket } from 'ws';
import { Server } from 'http';
import { LocationTrackingService } from './locationTracking';
import { createToken } from '../utils/jwt';

const { mockPoolQuery } = vi.hoisted(() => ({ mockPoolQuery: vi.fn() }));
vi.mock('../db/pool', () => ({ pool: { query: mockPoolQuery } }));
vi.mock('@clerk/backend', () => ({ verifyToken: vi.fn().mockRejectedValue(new Error('invalid clerk token')) }));

// Mock WebSocket and Server
vi.mock('ws', () => {
  class FakeWebSocketServer {
    on = vi.fn();
    close = vi.fn();
  }
  const FakeWebSocket = {
    CONNECTING: 0,
    OPEN: 1,
  };
  return {
    WebSocket: FakeWebSocket,
    Server: FakeWebSocketServer,
    default: { WebSocket: FakeWebSocket, Server: FakeWebSocketServer },
  };
});

vi.mock('http', () => ({
  Server: class {
    on = vi.fn();
    close = vi.fn();
  },
}));

vi.mock('./locationTracking', () => ({
  LocationTrackingService: class {
    emit = vi.fn();
  },
}));

const MockWebSocket = WebSocket as any;
const MockServer = Server as any;

describe('ChatWebSocketService', () => {
  let server: Server;
  let locationService: LocationTrackingService;
  let chatService: ChatWebSocketService;
  let mockWs: any;

  beforeEach(() => {
    server = new MockServer();
    locationService = new LocationTrackingService(server as any) as any;
    chatService = new ChatWebSocketService(server, locationService);
    mockWs = {
      readyState: 1, // OPEN
      send: vi.fn(),
      close: vi.fn(),
      on: vi.fn(),
    };
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('Construction', () => {
    it('should create a chat WebSocket service', () => {
      expect(chatService).toBeDefined();
      expect(server).toBeDefined();
      expect(locationService).toBeDefined();
    });
  });

  describe('Access control', () => {
    beforeEach(() => {
      mockPoolQuery.mockReset();
    });

    it('checks driver_id with the token identity (regression: default pool import)', async () => {
      mockPoolQuery.mockResolvedValueOnce({ rows: [{ 1: 1 }] });
      const hasAccess = await (chatService as any).verifyMissionAccess('mission-1', 'driver-1', 'driver');

      expect(mockPoolQuery).toHaveBeenCalledWith(
        expect.stringContaining('driver_id = $2'),
        ['mission-1', 'driver-1']
      );
      expect(hasAccess).toBe(true);
    });

    it('checks client_id for clients', async () => {
      mockPoolQuery.mockResolvedValueOnce({ rows: [] });
      const hasAccess = await (chatService as any).verifyMissionAccess('mission-1', 'other-client', 'client');

      expect(mockPoolQuery).toHaveBeenCalledWith(
        expect.stringContaining('client_id = $2'),
        ['mission-1', 'other-client']
      );
      expect(hasAccess).toBe(false);
    });

    it('rejects a connection without a token', () => {
      const cb = vi.fn();
      (chatService as any).verifyClient({ req: { url: '/api/chat/ws', headers: {} } }, cb);
      expect(cb).toHaveBeenCalledWith(false, 401, 'Authentication token required');
    });

    it('accepts a valid driver token and rejects a non-chat role', async () => {
      process.env.ADMIN_JWT_SECRET = 'test-secret';
      process.env.DRIVER_JWT_SECRET = 'test-secret';
      const okCb = vi.fn();
      const req: any = {
        url: `/api/chat/ws?token=${encodeURIComponent(createToken({ id: 'driver-1', role: 'driver' }))}`,
        headers: {},
      };
      (chatService as any).verifyClient({ req }, okCb);
      expect(okCb).toHaveBeenCalledWith(true);
      expect(req.chatIdentity).toEqual({ id: 'driver-1', type: 'driver' });

      const badCb = vi.fn();
      const req2: any = {
        url: `/api/chat/ws?token=${encodeURIComponent(createToken({ id: 'admin-1', role: 'admin' }))}`,
        headers: {},
      };
      (chatService as any).verifyClient({ req: req2 }, badCb);
      await vi.waitFor(() => expect(badCb).toHaveBeenCalledWith(false, 401, 'Authentication failed'));
    });

    it('auth message cannot spoof the token identity', async () => {
      process.env.ADMIN_JWT_SECRET = 'test-secret';
      mockPoolQuery.mockResolvedValue({ rows: [{ 1: 1 }] });
      const connectionHandler = (chatService as any).wss.on.mock.calls.find(
        (call: any[]) => call[0] === 'connection'
      )?.[1];
      expect(connectionHandler).toBeDefined();

      let onMessage: any;
      const ws: any = {
        readyState: 1,
        send: vi.fn(),
        close: vi.fn(),
        on: (event: string, fn: any) => { if (event === 'message') onMessage = fn; },
      };
      const req: any = { chatIdentity: { id: 'driver-real', type: 'driver' } };
      await connectionHandler(ws, req);

      await onMessage(Buffer.from(JSON.stringify({
        type: 'auth', userId: 'attacker', userType: 'driver', missionId: 'mission-1'
      })));

      const sent = JSON.parse(ws.send.mock.calls.at(-1)?.[0] ?? '{}');
      expect(sent.type).toBe('auth_success');
      expect(sent.userId).toBe('driver-real');
      expect((chatService as any).userSockets.has('attacker')).toBe(false);
    });
  });

  describe('Broadcasting', () => {
    it('should broadcast messages to mission room', () => {
      const serviceAny = chatService as any;
      const mockWs2 = {
        readyState: 1,
        send: vi.fn(),
      };

      serviceAny.clients.set('test-mission', new Map([
        ['user1', mockWs],
        ['user2', mockWs2],
      ]));

      const message = {
        type: 'chat_message' as const,
        missionId: 'test-mission',
        senderId: 'user1',
        senderType: 'client' as const,
        content: 'Hello, world!',
        timestamp: new Date(),
      };

      serviceAny.broadcastToMission('test-mission', message, 'user1');

      // Expect message to be sent to user2 (excluding sender user1)
      expect(mockWs2.send).toHaveBeenCalled();
      expect(mockWs.send).not.toHaveBeenCalled();
    });

    it('should broadcast to specific user', () => {
      const serviceAny = chatService as any;
      serviceAny.userSockets.set('user1', mockWs);

      const message = {
        type: 'chat_message' as const,
        missionId: 'test-mission',
        senderId: 'user1',
        senderType: 'client' as const,
        content: 'Hello!',
        timestamp: new Date(),
      };

      serviceAny.broadcastToUser('user1', message);
      expect(mockWs.send).toHaveBeenCalled();
    });
  });
});
