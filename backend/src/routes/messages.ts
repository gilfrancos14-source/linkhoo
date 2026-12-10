import { Router, Request, Response } from 'express';
import { body, query } from 'express-validator';
import { validateRequest } from '../utils/validateRequest';
import { getPool } from '../db/pool';
import { sendNotification } from '../services/notifications';
import { requireChatActor } from '../middleware/driverAuth';

const pool = getPool();

const router = Router();

// Get messages for a specific mission
router.get('/mission/:missionId',
  requireChatActor,
  [
    query('userId').notEmpty().withMessage('User ID is required'),
    query('userType').isIn(['client', 'driver']).withMessage('Valid user type is required'),
    validateRequest
  ],
  async (req: Request, res: Response) => {
    try {
      const { missionId } = req.params;
      const { userId, userType } = req.query;
      
      // Verify the user has access to this mission
      let accessCheck;
      if (userType === 'client') {
        accessCheck = 'SELECT 1 FROM missions WHERE id = $1 AND client_id = $2';
      } else {
        accessCheck = 'SELECT 1 FROM missions WHERE id = $1 AND driver_id = $2';
      }
      
      const accessResult = await pool.query(accessCheck, [missionId, userId]);
      if (accessResult.rows.length === 0) {
        return res.status(403).json({ error: 'Access denied to this mission' });
      }
      
      // Get messages for this mission
      const messagesResult = await pool.query(
        `SELECT m.id, m.content, m.sender_type, m.created_at, 
                c.first_name as client_first_name, c.last_name as client_last_name,
                d.first_name as driver_first_name, d.last_name as driver_last_name
         FROM messages m
         LEFT JOIN clients c ON m.sender_id = c.id AND m.sender_type = 'client'
         LEFT JOIN drivers d ON m.sender_id = d.id AND m.sender_type = 'driver'
         WHERE m.mission_id = $1
         ORDER BY m.created_at ASC`,
        [missionId]
      );
      
      res.json({
        messages: messagesResult.rows
      });
      
    } catch (error) {
      console.error('Get messages error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }
);

// Send a new message
router.post('/mission/:missionId',
  requireChatActor,
  [
    body('content').notEmpty().withMessage('Message content is required'),
    body('senderId').notEmpty().withMessage('Sender ID is required'),
    body('senderType').isIn(['client', 'driver']).withMessage('Valid sender type is required'),
    validateRequest
  ],
  async (req: Request, res: Response) => {
    try {
      const { missionId } = req.params;
      const { content, senderId, senderType } = req.body;
      
      // Verify the sender has access to this mission
      let accessCheck;
      if (senderType === 'client') {
        accessCheck = 'SELECT 1 FROM missions WHERE id = $1 AND client_id = $2';
      } else {
        accessCheck = 'SELECT 1 FROM missions WHERE id = $1 AND driver_id = $2';
      }
      
      const accessResult = await pool.query(accessCheck, [missionId, senderId]);
      if (accessResult.rows.length === 0) {
        return res.status(403).json({ error: 'Access denied to this mission' });
      }
      
      // Get the other user's ID and device token
      let otherUserQuery, otherUserIdField, deviceTokenField;
      if (senderType === 'client') {
        otherUserQuery = `
          SELECT d.id as other_user_id, d.device_token
          FROM missions m
          JOIN drivers d ON m.driver_id = d.id
          WHERE m.id = $1`;
        otherUserIdField = 'other_user_id';
        deviceTokenField = 'device_token';
      } else {
        otherUserQuery = `
          SELECT c.id as other_user_id, c.device_token
          FROM missions m
          JOIN clients c ON m.client_id = c.id
          WHERE m.id = $1`;
        otherUserIdField = 'other_user_id';
        deviceTokenField = 'device_token';
      }
      
      const otherUserResult = await pool.query(otherUserQuery, [missionId]);
      if (otherUserResult.rows.length === 0) {
        return res.status(404).json({ error: 'Mission not found' });
      }
      
      const otherUser = otherUserResult.rows[0];
      
      // Insert the message
      const messageResult = await pool.query(
        `INSERT INTO messages (mission_id, content, sender_id, sender_type)
         VALUES ($1, $2, $3, $4)
         RETURNING id, content, sender_type, created_at`,
        [missionId, content, senderId, senderType]
      );
      
      const message = messageResult.rows[0];
      
      // Send notification to the other user
      if (otherUser[deviceTokenField]) {
        const notificationTitle = senderType === 'client' ? 'Nouveau message du client' : 'Nouveau message du chauffeur';
        const notificationBody = content.substring(0, 100) + (content.length > 100 ? '...' : '');
        
        await sendNotification(
          otherUser[deviceTokenField],
          notificationTitle,
          notificationBody
        );
      }
      
      res.json({
        message: 'Message sent successfully',
        sentMessage: {
          id: message.id,
          content: message.content,
          senderType: message.sender_type,
          createdAt: message.created_at
        }
      });
      
    } catch (error) {
      console.error('Send message error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }
);

// Mark messages as read
router.patch('/mission/:missionId/read',
  requireChatActor,
  [
    body('userId').notEmpty().withMessage('User ID is required'),
    body('userType').isIn(['client', 'driver']).withMessage('Valid user type is required'),
    validateRequest
  ],
  async (req: Request, res: Response) => {
    try {
      const { missionId } = req.params;
      const { userId, userType } = req.body;
      
      // Verify the user has access to this mission
      let accessCheck;
      if (userType === 'client') {
        accessCheck = 'SELECT 1 FROM missions WHERE id = $1 AND client_id = $2';
      } else {
        accessCheck = 'SELECT 1 FROM missions WHERE id = $1 AND driver_id = $2';
      }
      
      const accessResult = await pool.query(accessCheck, [missionId, userId]);
      if (accessResult.rows.length === 0) {
        return res.status(403).json({ error: 'Access denied to this mission' });
      }
      
      // Mark messages as read for this user
      await pool.query(
        `UPDATE messages 
         SET read_at = now() 
         WHERE mission_id = $1 
         AND sender_type != $2 
         AND read_at IS NULL`,
        [missionId, userType]
      );
      
      res.json({
        message: 'Messages marked as read'
      });
      
    } catch (error) {
      console.error('Mark messages as read error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }
);

export default router;