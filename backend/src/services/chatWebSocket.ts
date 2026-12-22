import { Server as WebSocketServer, WebSocket } from 'ws';
import { Server } from 'http';
import { LocationTrackingService } from './locationTracking';
import { pool } from '../db/pool';
import { verifyTokenSync } from '../utils/jwt';
import { insertMissionMessage, markMissionMessagesRead } from './missionMessages';

interface ChatUser {
  id: string;
  type: 'client' | 'driver';
  missionId?: string;
}

interface ChatMessage {
  type: 'chat_message';
  missionId: string;
  senderId: string;
  senderType: 'client' | 'driver';
  content: string;
  timestamp: Date;
}

interface ChatTyping {
  type: 'typing_start' | 'typing_stop';
  missionId: string;
  senderId: string;
  senderType: 'client' | 'driver';
}

interface ChatReadReceipt {
  type: 'message_read';
  missionId: string;
  messageId: string;
  readerId: string;
  readerType: 'client' | 'driver';
  timestamp: Date;
}

type ChatData = ChatMessage | ChatTyping | ChatReadReceipt;

export class ChatWebSocketService {
  private wss: WebSocketServer;
  private clients: Map<string, Map<string, WebSocket>> = new Map(); // missionId -> Map<userId, socket>
  private userSockets: Map<string, WebSocket> = new Map(); // userId -> socket
  private userTypes: Map<string, 'client' | 'driver'> = new Map();
  private locationService: LocationTrackingService;

  constructor(server: Server, locationService: LocationTrackingService) {
    this.wss = new WebSocketServer({
      server,
      path: '/api/chat/ws',
      verifyClient: this.verifyClient.bind(this)
    });

    this.locationService = locationService;
    this.setupWebSocketHandlers();
  }

  /**
   * Vraie authentification : JWT driver (role=driver) ou token Clerk pour les
   * clients. L'identité est résolue côté serveur, never from the `auth` message.
   */
  private verifyClient(info: { req: any }, callback: (result: boolean, code?: number, msg?: string) => void) {
    const req = info.req;
    try {
      const url = new URL(req.url || '', `http://${req.headers?.host || 'localhost'}`);
      const token = url.searchParams.get('token') || req.headers?.authorization?.replace(/^Bearer\s+/i, '');
      if (!token) {
        callback(false, 401, 'Authentication token required');
        return;
      }
      try {
        const decoded = verifyTokenSync(token);
        if ((decoded?.role === 'driver' || decoded?.role === 'client')
          && typeof decoded.id === 'string' && decoded.id) {
          req.chatIdentity = { id: decoded.id, type: decoded.role };
          callback(true);
          return;
        }
      } catch {
        // not an app JWT - try Clerk (clients)
      }
      void (async () => {
        try {
          const { verifyToken } = await import('@clerk/backend');
          const payload = await verifyToken(token, {
            secretKey: process.env.CLERK_SECRET_KEY!,
            clockSkewInMs: 60_000,
          });
          const r = await pool.query('SELECT id FROM clients WHERE clerk_user_id = $1', [payload.sub]);
          if (r.rows.length === 0) {
            callback(false, 403, 'Invalid chat identity');
            return;
          }
          req.chatIdentity = { id: String(r.rows[0].id), type: 'client' };
          callback(true);
        } catch (error) {
          console.error('WebSocket connection verification failed:', error);
          callback(false, 401, 'Authentication failed');
        }
      })();
    } catch (error) {
      console.error('WebSocket connection verification failed:', error);
      callback(false, 401, 'Authentication failed');
    }
  }

  private setupWebSocketHandlers() {
    this.wss.on('connection', (ws: WebSocket, req: any) => {
      const identity = req?.chatIdentity as { id: string; type: 'client' | 'driver' } | undefined;
      if (!identity) {
        ws.close(1008, 'Unauthenticated');
        return;
      }

      // L'identité vient du token vérifié, jamais du message `auth`.
      const userId: string = identity.id;
      const userType: 'client' | 'driver' = identity.type;
      let missionId: string | null = null;

      this.userSockets.set(userId, ws);
      this.userTypes.set(userId, userType);

      ws.on('message', async (data) => {
        try {
          const message = JSON.parse(data.toString());

          if (message.type === 'auth') {
            const requestedMissionId = typeof message.missionId === 'string' ? message.missionId : null;
            if (requestedMissionId) {
              const allowed = await this.verifyMissionAccess(requestedMissionId, userId, userType);
              if (!allowed) {
                ws.send(JSON.stringify({ type: 'error', error: 'Access denied to this mission' }));
                return;
              }
              missionId = requestedMissionId;
              this.addToMissionRoom(requestedMissionId, userId, ws);
            }
            ws.send(JSON.stringify({ type: 'auth_success', userId }));
            return;
          }

          if (message.type === 'chat_message' && missionId) {
            await this.handleChatMessage(message, userId, userType, missionId, ws);
            return;
          }

          if ((message.type === 'typing_start' || message.type === 'typing_stop') && missionId) {
            this.handleTypingIndicator(message, userId, userType, missionId, ws);
            return;
          }

          if (message.type === 'message_read' && missionId) {
            await this.handleReadReceipt(message, userId, userType, missionId);
            return;
          }

        } catch (error) {
          console.error('Error handling WebSocket message:', error);
          ws.send(JSON.stringify({ type: 'error', error: 'Message processing failed' }));
        }
      });

      ws.on('close', () => {
        if (userId && missionId) {
          this.removeFromMissionRoom(missionId, userId);
        }
        if (this.userSockets.get(userId) === ws) {
          this.userSockets.delete(userId);
          this.userTypes.delete(userId);
        }
      });

      ws.on('error', (error) => {
        console.error('WebSocket error:', error);
      });
    });
  }

  private async handleChatMessage(
    message: ChatMessage,
    userId: string,
    userType: 'client' | 'driver',
    missionId: string,
    ws: WebSocket
  ) {
    const hasAccess = await this.verifyMissionAccess(missionId, userId, userType);
    if (!hasAccess) {
      ws.send(JSON.stringify({ type: 'error', error: 'Access denied' }));
      return;
    }

    try {
      await insertMissionMessage({
        missionId,
        content: String(message.content),
        senderId: userId,
        senderType: userType,
      });

      const chatData: ChatMessage = {
        type: 'chat_message',
        missionId,
        senderId: userId,
        senderType: userType,
        content: message.content,
        timestamp: new Date()
      };
      this.broadcastToMission(missionId, chatData, userId);

      const otherUserResult = await pool.query(
        `SELECT d.device_token
         FROM missions m
         LEFT JOIN drivers d ON m.driver_id = d.id
         LEFT JOIN clients c ON m.client_id = c.id
         WHERE m.id = $1 AND
               ((m.client_id = $2 AND d.device_token IS NOT NULL) OR
                (m.driver_id = $2 AND c.device_token IS NOT NULL))`,
        [missionId, userId]
      );

      if (otherUserResult.rows.length > 0 && otherUserResult.rows[0].device_token) {
        const { sendNotification } = require('./notifications');
        await sendNotification(
          otherUserResult.rows[0].device_token,
          'Nouveau message',
          String(message.content).substring(0, 100),
          { type: 'chat_message', missionId: String(missionId) }
        );
      }
    } catch (error) {
      console.error('Error storing chat message:', error);
      ws.send(JSON.stringify({ type: 'error', error: 'Failed to send message' }));
    }
  }

  private handleTypingIndicator(
    message: ChatTyping,
    userId: string,
    userType: 'client' | 'driver',
    missionId: string,
    _ws: WebSocket
  ) {
    if (!missionId) return;
    this.broadcastToMission(missionId, { ...message, senderId: userId, senderType: userType }, userId);
  }

  private async handleReadReceipt(
    message: ChatReadReceipt,
    userId: string,
    userType: 'client' | 'driver',
    missionId: string
  ) {
    try {
      await pool.query(
        `UPDATE mission_messages SET read_at = now()
         WHERE id = $1 AND mission_id = $2 AND sender_type != $3 AND read_at IS NULL`,
        [message.messageId, missionId, userType]
      );
      this.broadcastToMission(missionId, {
        ...message,
        readerId: userId,
        readerType: userType,
        timestamp: new Date()
      }, userId);
    } catch (error) {
      console.error('Error storing read receipt:', error);
    }
  }

  private addToMissionRoom(missionId: string, userId: string, ws: WebSocket) {
    if (!this.clients.has(missionId)) {
      this.clients.set(missionId, new Map());
    }
    this.clients.get(missionId)!.set(userId, ws);
  }

  private removeFromMissionRoom(missionId: string, userId: string) {
    const missionRoom = this.clients.get(missionId);
    if (!missionRoom) return;
    missionRoom.delete(userId);
    if (missionRoom.size === 0) this.clients.delete(missionId);
  }

  private broadcastToMission(missionId: string, data: ChatData, excludeUserId?: string) {
    const missionRoom = this.clients.get(missionId);
    if (!missionRoom) return;
    const message = JSON.stringify(data);
    missionRoom.forEach((ws, userId) => {
      if (userId !== excludeUserId && ws.readyState === WebSocket.OPEN) ws.send(message);
    });
  }

  private async verifyMissionAccess(missionId: string, userId: string, userType: 'client' | 'driver'): Promise<boolean> {
    try {
      const result = await pool.query(
        `SELECT 1 FROM missions WHERE id = $1 AND ${userType === 'client' ? 'client_id' : 'driver_id'} = $2`,
        [missionId, userId]
      );
      return result.rows.length > 0;
    } catch (error) {
      console.error('Error verifying mission access:', error);
      return false;
    }
  }

  public broadcastToUser(userId: string, data: ChatData) {
    const ws = this.userSockets.get(userId);
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
  }

  public getConnectedUsers(): ChatUser[] {
    return Array.from(this.userSockets.keys()).map((id) => ({
      id,
      type: this.userTypes.get(id) ?? 'client'
    }));
  }
}
