import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ChatRoomManager } from './chatRoomManager';

describe('ChatRoomManager', () => {
  let roomManager: ChatRoomManager;

  beforeEach(() => {
    roomManager = new ChatRoomManager();
  });

  afterEach(() => {
    roomManager.shutdown();
  });

  describe('User room management', () => {
    it('should add user to room', () => {
      const mockSocket = { readyState: 1 };
      
      roomManager.addUserToRoom('user1', 'client', 'mission1', mockSocket);
      
      const room = roomManager.getRoom('mission_mission1');
      expect(room).toBeDefined();
      expect(room?.users.has('user1')).toBe(true);
      expect(room?.users.get('user1')?.socket).toBe(mockSocket);
    });

    it('should remove user from room', () => {
      const mockSocket1 = { readyState: 1 };
      const mockSocket2 = { readyState: 1 };
      
      roomManager.addUserToRoom('user1', 'client', 'mission1', mockSocket1);
      roomManager.addUserToRoom('user2', 'driver', 'mission1', mockSocket2);
      roomManager.removeUserFromRoom('user1');
      
      const room = roomManager.getRoom('mission_mission1');
      expect(room).toBeDefined();
      expect(room?.users.has('user1')).toBe(false);
      expect(room?.users.has('user2')).toBe(true);
    });

    it('should clean up empty rooms', () => {
      const mockSocket = { readyState: 1 };
      
      roomManager.addUserToRoom('user1', 'client', 'mission1', mockSocket);
      roomManager.removeUserFromRoom('user1');
      
      const room = roomManager.getRoom('mission_mission1');
      expect(room).toBeUndefined();
    });

    it('should handle multiple users in same room', () => {
      const mockSocket1 = { readyState: 1 };
      const mockSocket2 = { readyState: 1 };
      
      roomManager.addUserToRoom('user1', 'client', 'mission1', mockSocket1);
      roomManager.addUserToRoom('user2', 'driver', 'mission1', mockSocket2);
      
      const room = roomManager.getRoom('mission_mission1');
      expect(room?.users.size).toBe(2);
      expect(room?.users.has('user1')).toBe(true);
      expect(room?.users.has('user2')).toBe(true);
    });
  });

  describe('Message management', () => {
    it('should add message to room', () => {
      const mockSocket = { readyState: 1 };
      
      roomManager.addUserToRoom('user1', 'client', 'mission1', mockSocket);
      roomManager.addMessageToRoom('mission_mission1', {
        type: 'chat_message',
        content: 'Hello, world!',
        senderId: 'user1',
        senderType: 'client'
      });
      
      const messages = roomManager.getMessagesFromRoom('mission_mission1');
      expect(messages).toHaveLength(1);
      expect(messages[0].content).toBe('Hello, world!');
    });

    it('should limit messages per room', () => {
      const mockSocket = { readyState: 1 };
      
      roomManager.addUserToRoom('user1', 'client', 'mission1', mockSocket);
      
      // Add more messages than the limit
      for (let i = 0; i < 1005; i++) {
        roomManager.addMessageToRoom('mission_mission1', {
          type: 'chat_message',
          content: `Message ${i}`,
          senderId: 'user1',
          senderType: 'client'
        });
      }
      
      const messages = roomManager.getMessagesFromRoom('mission_mission1');
      expect(messages.length).toBeLessThanOrEqual(1000);
    });

    it('should broadcast message to room', () => {
      const mockSocket1 = { readyState: 1, send: vi.fn() };
      const mockSocket2 = { readyState: 1, send: vi.fn() };
      
      roomManager.addUserToRoom('user1', 'client', 'mission1', mockSocket1);
      roomManager.addUserToRoom('user2', 'driver', 'mission1', mockSocket2);
      
      const message = {
        type: 'chat_message',
        content: 'Hello, world!',
        senderId: 'user1',
        senderType: 'client'
      };
      
      roomManager.broadcastToRoom('mission_mission1', message, 'user1');
      
      // Expect message to be sent to all users except sender
      expect(mockSocket2.send).toHaveBeenCalledWith(JSON.stringify(message));
      expect(mockSocket1.send).not.toHaveBeenCalled();
    });
  });

  describe('Room statistics', () => {
    it('should provide room statistics', () => {
      const mockSocket1 = { readyState: 1 };
      const mockSocket2 = { readyState: 1 };
      
      roomManager.addUserToRoom('user1', 'client', 'mission1', mockSocket1);
      roomManager.addUserToRoom('user2', 'driver', 'mission1', mockSocket2);
      roomManager.addUserToRoom('user3', 'client', 'mission2', mockSocket1);
      
      const stats = roomManager.getRoomStats();
      
      expect(stats.totalRooms).toBe(2);
      expect(stats.totalUsers).toBe(3);
      expect(stats.rooms).toHaveLength(2);
      
      const mission1Room = stats.rooms.find(r => r.missionId === 'mission1');
      expect(mission1Room?.userCount).toBe(2);
      expect(mission1Room?.messageCount).toBe(0);
    });

    it('should track user activity', () => {
      const mockSocket = { readyState: 1 };
      
      roomManager.addUserToRoom('user1', 'client', 'mission1', mockSocket);
      
      const initialActivity = roomManager.getRoom('mission_mission1')?.lastActivity;
      
      // Update activity
      roomManager.updateUserActivity('user1');
      
      const updatedActivity = roomManager.getRoom('mission_mission1')?.lastActivity;
      
      expect(updatedActivity).toBeGreaterThanOrEqual(initialActivity!);
    });
  });

  describe('User room lookup', () => {
    it('should get user rooms', () => {
      const mockSocket = { readyState: 1 };
      
      roomManager.addUserToRoom('user1', 'client', 'mission1', mockSocket);
      roomManager.addUserToRoom('user1', 'driver', 'mission2', mockSocket);
      
      const userRooms = roomManager.getUserRooms('user1');
      
      expect(userRooms).toHaveLength(2);
      expect(userRooms.every(room => room.id.startsWith('mission_'))).toBe(true);
    });

    it('should check if user is in room', () => {
      const mockSocket = { readyState: 1 };
      
      roomManager.addUserToRoom('user1', 'client', 'mission1', mockSocket);
      
      expect(roomManager.isUserInRoom('user1', 'mission_mission1')).toBe(true);
      expect(roomManager.isUserInRoom('user1', 'mission_mission2')).toBe(false);
    });

    it('should get users in room', () => {
      const mockSocket1 = { readyState: 1 };
      const mockSocket2 = { readyState: 1 };
      
      roomManager.addUserToRoom('user1', 'client', 'mission1', mockSocket1);
      roomManager.addUserToRoom('user2', 'driver', 'mission1', mockSocket2);
      
      const users = roomManager.getUsersInRoom('mission_mission1');
      
      expect(users).toHaveLength(2);
      expect(users.some(u => u.userId === 'user1')).toBe(true);
      expect(users.some(u => u.userId === 'user2')).toBe(true);
    });
  });

  describe('Cleanup', () => {
    it('should clean up inactive rooms', () => {
      const mockSocket = { readyState: 1 };
      
      // Add a room
      roomManager.addUserToRoom('user1', 'client', 'mission1', mockSocket);
      
      // Simulate inactivity by manipulating the last activity time
      const room = roomManager.getRoom('mission_mission1');
      if (room) {
        room.lastActivity = Date.now() - 301000; // 5 minutes and 1 second ago
        room.users.forEach((user) => {
          user.lastActivity = Date.now() - 301000; // inactive user
        });
      }
      
      // Trigger cleanup
      roomManager['cleanupInactiveRooms']();
      
      expect(roomManager.getRoom('mission_mission1')).toBeUndefined();
    });

    it('should keep rooms with active users', () => {
      const mockSocket = { readyState: 1 };
      
      // Add a room
      roomManager.addUserToRoom('user1', 'client', 'mission1', mockSocket);
      
      // Update user activity to keep room active
      roomManager.updateUserActivity('user1');
      
      // Simulate room inactivity
      const room = roomManager.getRoom('mission_mission1');
      if (room) {
        room.lastActivity = Date.now() - 301000; // 5 minutes and 1 second ago
      }
      
      // Trigger cleanup
      roomManager['cleanupInactiveRooms']();
      
      expect(roomManager.getRoom('mission_mission1')).toBeDefined();
    });
  });
});