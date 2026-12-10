import { ChatWebSocketConfig } from '../config/chatWebSocketConfig';

interface UserRoom {
  userId: string;
  userType: 'client' | 'driver';
  missionId: string;
  socket: any;
  lastActivity: number;
}

interface Room {
  id: string;
  missionId: string;
  users: Map<string, UserRoom>;
  messages: any[];
  createdAt: number;
  lastActivity: number;
}

export class ChatRoomManager {
  private rooms: Map<string, Room> = new Map();
  private userRooms: Map<string, Set<string>> = new Map(); // userId -> Set<roomId>
  private cleanupInterval: NodeJS.Timeout;
  private config = ChatWebSocketConfig;

  constructor() {
    // Start cleanup interval
    this.cleanupInterval = setInterval(() => {
      this.cleanupInactiveRooms();
    }, this.config.roomIdleTimeout);
  }

  /**
   * Add a user to a mission room
   */
  public addUserToRoom(
    userId: string, 
    userType: 'client' | 'driver', 
    missionId: string, 
    socket: any
  ): void {
    const roomId = this.config.roomPrefixes.MISSION + missionId;
    
    // Create room if it doesn't exist
    if (!this.rooms.has(roomId)) {
      this.rooms.set(roomId, {
        id: roomId,
        missionId,
        users: new Map(),
        messages: [],
        createdAt: Date.now(),
        lastActivity: Date.now()
      });
    }
    
    const room = this.rooms.get(roomId)!;
    
    // Add user to room
    room.users.set(userId, {
      userId,
      userType,
      missionId,
      socket,
      lastActivity: Date.now()
    });
    
    // Update user room mapping
    if (!this.userRooms.has(userId)) {
      this.userRooms.set(userId, new Set());
    }
    this.userRooms.get(userId)!.add(roomId);
    
    console.log(`User ${userId} (${userType}) added to room ${roomId}`);
  }

  /**
   * Remove a user from a room
   */
  public removeUserFromRoom(userId: string): void {
    const userRooms = this.userRooms.get(userId);
    if (!userRooms) return;
    
    userRooms.forEach((roomId) => {
      const room = this.rooms.get(roomId);
      if (room) {
        room.users.delete(userId);
        
        // Clean up empty rooms
        if (room.users.size === 0) {
          this.rooms.delete(roomId);
          console.log(`Room ${roomId} cleaned up (empty)`);
        } else {
          room.lastActivity = Date.now();
        }
      }
    });
    
    userRooms.clear();
    this.userRooms.delete(userId);
    console.log(`User ${userId} removed from rooms`);
  }

  /**
   * Get a room by ID
   */
  public getRoom(roomId: string): Room | undefined {
    return this.rooms.get(roomId);
  }

  /**
   * Get all rooms for a user
   */
  public getUserRooms(userId: string): Room[] {
    const userRooms = this.userRooms.get(userId);
    if (!userRooms) return [];
    
    const rooms: Room[] = [];
    userRooms.forEach((roomId) => {
      const room = this.rooms.get(roomId);
      if (room) rooms.push(room);
    });
    return rooms;
  }

  /**
   * Get all users in a room
   */
  public getUsersInRoom(roomId: string): UserRoom[] {
    const room = this.rooms.get(roomId);
    if (!room) return [];
    
    return Array.from(room.users.values());
  }

  /**
   * Add a message to a room
   */
  public addMessageToRoom(roomId: string, message: any): void {
    const room = this.rooms.get(roomId);
    if (room) {
      room.messages.push({
        ...message,
        timestamp: Date.now()
      });
      
      // Keep only the latest messages
      if (room.messages.length > this.config.maxMessagesPerRoom) {
        room.messages = room.messages.slice(-this.config.maxMessagesPerRoom);
      }
      
      room.lastActivity = Date.now();
    }
  }

  /**
   * Get messages from a room
   */
  public getMessagesFromRoom(roomId: string): any[] {
    const room = this.rooms.get(roomId);
    return room ? room.messages : [];
  }

  /**
   * Broadcast a message to all users in a room
   */
  public broadcastToRoom(roomId: string, message: any, excludeUserId?: string): void {
    const room = this.rooms.get(roomId);
    if (!room) return;
    
    const messageString = JSON.stringify(message);
    
    room.users.forEach((user, userId) => {
      if (userId !== excludeUserId && user.socket.readyState === 1) { // WebSocket.OPEN = 1
        user.socket.send(messageString);
      }
    });
    
    room.lastActivity = Date.now();
  }

  /**
   * Check if a user is in a specific room
   */
  public isUserInRoom(userId: string, roomId: string): boolean {
    const room = this.rooms.get(roomId);
    return room ? room.users.has(userId) : false;
  }

  /**
   * Get room statistics
   */
  public getRoomStats(): { totalRooms: number; totalUsers: number; rooms: any[] } {
    const rooms = Array.from(this.rooms.values()).map(room => ({
      id: room.id,
      missionId: room.missionId,
      userCount: room.users.size,
      messageCount: room.messages.length,
      createdAt: room.createdAt,
      lastActivity: room.lastActivity
    }));
    
    return {
      totalRooms: this.rooms.size,
      totalUsers: this.userRooms.size,
      rooms
    };
  }

  /**
   * Clean up inactive rooms
   */
  private cleanupInactiveRooms(): void {
    const now = Date.now();
    
    for (const [roomId, room] of this.rooms) {
      // Check if room is inactive
      if (now - room.lastActivity > this.config.roomIdleTimeout) {
        // Check if any user is still active
        let hasActiveUsers = false;
        
        room.users.forEach((user) => {
          if (now - user.lastActivity < this.config.roomIdleTimeout) {
            hasActiveUsers = true;
          }
        });
        
        // Remove room if no active users
        if (!hasActiveUsers) {
          // Remove all users from userRooms mapping
          room.users.forEach((user) => {
            this.userRooms.delete(user.userId);
          });
          
          this.rooms.delete(roomId);
          console.log(`Room ${roomId} cleaned up (inactive)`);
        }
      }
    }
  }

  /**
   * Update user activity
   */
  public updateUserActivity(userId: string): void {
    const userRooms = this.userRooms.get(userId);
    if (!userRooms) return;
    
    userRooms.forEach((roomId) => {
      const room = this.rooms.get(roomId);
      if (room) {
        const user = room.users.get(userId);
        if (user) {
          user.lastActivity = Date.now();
          room.lastActivity = Date.now();
        }
      }
    });
  }

  /**
   * Shutdown the room manager
   */
  public shutdown(): void {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
    }
    
    this.rooms.clear();
    this.userRooms.clear();
    console.log('ChatRoomManager shutdown');
  }
}

export default ChatRoomManager;