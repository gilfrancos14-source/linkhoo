import { randomUUID } from 'node:crypto';
import { Router, Request, Response, NextFunction } from 'express';
import { body, query } from 'express-validator';
import { pool } from '../db/pool';
import { requireChatActor, requireDriverAuth, getDriverIdentity } from '../middleware/driverAuth';
import { sendNotification } from '../services/notifications';
import { validateRequest } from '../utils/validateRequest';
import { dbAdmin } from '../config/db';
import { requireClerkAuth } from '../middleware/clerkAuth';
import { requireProfile } from '../middleware/requireProfile';
import { createClientLimiter } from '../utils/rateLimiters';
import { containsPhoneNumber } from '../utils/phoneInText';
import { notifyClientNewMessage } from '../services/clientNotifications';
import { notifyGerantNewMessage } from '../services/gerantNotifications';
import { getUnreadSummaryForDriver } from '../services/missionMessages';
import {
  conversationCreateSchema,
  conversationParamsSchema,
  inboxQuerySchema,
  messagePageQuerySchema,
  messageSendSchema,
} from '../validations/message';

const router = Router();
/** Surface client (`/api/client/messages`) : acteur déjà résolu par la surface. */
export const clientRouter = Router();
/** Surface g�rant (`/api/gerant/messages`) : acteur d�j� r�solu par la surface. */
export const gerantRouter = Router();
export const chauffeurRouter = Router();

// ═══════════════════════ Chat taxi (missions) ═══════════════════════
// Routes consommées par l'app mobile chauffeur (/api/messages/mission/*).
// Déclarées AVANT le middleware Clerk : elles gardent leur authentification
// dédiée (requireChatActor, JWT chauffeur/client) et restent inchangées.
// ═════════════════════════════════════════════════════════════════════
// Mission chat (chauffeur surface)
// Get messages for a specific mission
// Unread summary for chauffeur (mission chat)
chauffeurRouter.get('/unread-summary', requireDriverAuth, async (req: Request, res: Response) => {
  try {
    const driverId = getDriverIdentity(req)?.id;
    if (!driverId) return res.status(401).json({ error: 'Unauthorized' });
    const summaries = await getUnreadSummaryForDriver(driverId);
    return res.json({ summaries });
  } catch (error) {
    console.error('Get unread summary error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

chauffeurRouter.get('/mission/:missionId',
  requireChatActor,
  [
    query('userId').optional().isString(),
    query('userType').optional().isIn(['client', 'driver']),
    validateRequest
  ],
  async (req: Request, res: Response) => {
    try {
      const { missionId } = req.params;
      const actor = (req as any).actor as { type?: string; id?: string } | undefined;
      const userType = actor?.type === 'chauffeur' ? 'driver' : actor?.type === 'client' ? 'client' : String(req.query.userType || '');
      const userId = actor?.id || String(req.query.userId || '');
      if (!userId || (userType !== 'client' && userType !== 'driver')) {
        return res.status(400).json({ error: 'Identité utilisateur invalide' });
      }
      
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
                c.prenom as client_first_name, c.nom as client_last_name,
                d.first_name as driver_first_name, d.last_name as driver_last_name
         FROM mission_messages m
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
chauffeurRouter.post('/mission/:missionId',
  requireChatActor,
  [
    body('content').notEmpty().withMessage('Message content is required'),
    body('senderId').optional().isString(),
    body('senderType').optional().isIn(['client', 'driver']),
    validateRequest
  ],
  async (req: Request, res: Response) => {
    try {
      const { missionId } = req.params;
      const actor = (req as any).actor as { type?: string; id?: string } | undefined;
      const senderType = actor?.type === 'chauffeur' ? 'driver' : actor?.type === 'client' ? 'client' : String(req.body.senderType || '');
      const senderId = actor?.id || String(req.body.senderId || '');
      const content = String(req.body.content || '');
      if (!senderId || (senderType !== 'client' && senderType !== 'driver')) {
        return res.status(400).json({ error: 'Identité utilisateur invalide' });
      }
      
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
      let otherUserQuery, deviceTokenField;
      if (senderType === 'client') {
        otherUserQuery = `
          SELECT d.id as other_user_id, d.device_token
          FROM missions m
          JOIN drivers d ON m.driver_id = d.id
          WHERE m.id = $1`;
        deviceTokenField = 'device_token';
      } else {
        otherUserQuery = `
          SELECT c.id as other_user_id, c.device_token
          FROM missions m
          JOIN clients c ON m.client_id = c.id
          WHERE m.id = $1`;
        deviceTokenField = 'device_token';
      }
      
      const otherUserResult = await pool.query(otherUserQuery, [missionId]);
      if (otherUserResult.rows.length === 0) {
        return res.status(404).json({ error: 'Mission not found' });
      }
      
      const otherUser = otherUserResult.rows[0];
      
      // Insert the message
      const messageResult = await pool.query(
        `INSERT INTO mission_messages (mission_id, content, sender_id, sender_type)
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
          notificationBody,
          { type: 'chat_message', missionId: String(missionId) }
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
chauffeurRouter.patch('/mission/:missionId/read',
  requireChatActor,
  [
    body('userId').optional().isString(),
    body('userType').optional().isIn(['client', 'driver']),
    validateRequest
  ],
  async (req: Request, res: Response) => {
    try {
      const { missionId } = req.params;
      const actor = (req as any).actor as { type?: string; id?: string } | undefined;
      const userType = actor?.type === 'chauffeur' ? 'driver' : actor?.type === 'client' ? 'client' : String(req.body.userType || '');
      const userId = actor?.id || String(req.body.userId || '');
      if (!userId || (userType !== 'client' && userType !== 'driver')) {
        return res.status(400).json({ error: 'Identité utilisateur invalide' });
      }
      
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
        `UPDATE mission_messages SET read_at = now() 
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


// Get messages for a specific mission
router.get('/mission/:missionId',
  requireChatActor,
  [
    query('userId').optional().isString(),
    query('userType').optional().isIn(['client', 'driver']),
    validateRequest
  ],
  async (req: Request, res: Response) => {
    try {
      const { missionId } = req.params;
      const actor = (req as any).actor as { type?: string; id?: string } | undefined;
      const userType = actor?.type === 'chauffeur' ? 'driver' : actor?.type === 'client' ? 'client' : String(req.query.userType || '');
      const userId = actor?.id || String(req.query.userId || '');
      if (!userId || (userType !== 'client' && userType !== 'driver')) {
        return res.status(400).json({ error: 'Identité utilisateur invalide' });
      }
      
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
                c.prenom as client_first_name, c.nom as client_last_name,
                d.first_name as driver_first_name, d.last_name as driver_last_name
         FROM mission_messages m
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
    body('senderId').optional().isString(),
    body('senderType').optional().isIn(['client', 'driver']),
    validateRequest
  ],
  async (req: Request, res: Response) => {
    try {
      const { missionId } = req.params;
      const actor = (req as any).actor as { type?: string; id?: string } | undefined;
      const senderType = actor?.type === 'chauffeur' ? 'driver' : actor?.type === 'client' ? 'client' : String(req.body.senderType || '');
      const senderId = actor?.id || String(req.body.senderId || '');
      const content = String(req.body.content || '');
      if (!senderId || (senderType !== 'client' && senderType !== 'driver')) {
        return res.status(400).json({ error: 'Identité utilisateur invalide' });
      }
      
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
      let otherUserQuery, deviceTokenField;
      if (senderType === 'client') {
        otherUserQuery = `
          SELECT d.id as other_user_id, d.device_token
          FROM missions m
          JOIN drivers d ON m.driver_id = d.id
          WHERE m.id = $1`;
        deviceTokenField = 'device_token';
      } else {
        otherUserQuery = `
          SELECT c.id as other_user_id, c.device_token
          FROM missions m
          JOIN clients c ON m.client_id = c.id
          WHERE m.id = $1`;
        deviceTokenField = 'device_token';
      }
      
      const otherUserResult = await pool.query(otherUserQuery, [missionId]);
      if (otherUserResult.rows.length === 0) {
        return res.status(404).json({ error: 'Mission not found' });
      }
      
      const otherUser = otherUserResult.rows[0];
      
      // Insert the message
      const messageResult = await pool.query(
        `INSERT INTO mission_messages (mission_id, content, sender_id, sender_type)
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
          notificationBody,
          { type: 'chat_message', missionId: String(missionId) }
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
    body('userId').optional().isString(),
    body('userType').optional().isIn(['client', 'driver']),
    validateRequest
  ],
  async (req: Request, res: Response) => {
    try {
      const { missionId } = req.params;
      const actor = (req as any).actor as { type?: string; id?: string } | undefined;
      const userType = actor?.type === 'chauffeur' ? 'driver' : actor?.type === 'client' ? 'client' : String(req.body.userType || '');
      const userId = actor?.id || String(req.body.userId || '');
      if (!userId || (userType !== 'client' && userType !== 'driver')) {
        return res.status(400).json({ error: 'Identité utilisateur invalide' });
      }
      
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
        `UPDATE mission_messages SET read_at = now() 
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

// ═════════════ Messagerie hébergement (client ↔ gérant) ═════════════


// Écritures de chat bornées (30 / 15 min) : assez pour une vraie
// conversation, insuffisant pour du spam en rafale. La prise de lecture
// (markRead) est idempotente et reste sur le limiteur générique.
const messagesWriteLimiter = createClientLimiter({ limit: 30, prefix: 'messages-write' });
const messagesReadLimiter = createClientLimiter({ prefix: 'messages-read' });

router.use(requireClerkAuth);

interface ConversationRow {
  id: string;
  room_id: string;
  client_id: string;
  gerant_id: string;
  client_name: string;
  client_email: string;
  last_message_at: string | null;
  created_at: string;
}

async function findConversation(id: string): Promise<ConversationRow | null> {
  const { data, error } = await dbAdmin
    .from('conversations')
    .select(
      'id, room_id, client_id, gerant_id, client_name, client_email, last_message_at, created_at',
    )
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return (data as ConversationRow | null) ?? null;
}

/** Rôle du participant connecté, ou null si l'utilisateur n'est pas de la
    conversation (l'appelant répond alors 404 pour ne pas révéler
    l'existence d'une conversation tierse). */
function participantRole(
  conversation: ConversationRow,
  authUserId: string,
): 'client' | 'gerant' | null {
  if (conversation.client_id === authUserId) return 'client';
  if (conversation.gerant_id === authUserId) return 'gerant';
  return null;
}

/**
 * Vrai si le gérant (identifié par son clerk_user_id) a un profil vérifié.
 *
 * Un point-lookup indexé unique par envoi : volontairement isolé plutôt
 * qu'embarqué via `conversations → rooms → gerants`. `conversations.gerant_id`
 * n'a pas de clé étrangère vers `gerants` (seul `rooms.gerant_id` en a une),
 * donc un embed PostgREST serait fragile et sans gain perceptible.
 */
async function isGerantVerified(gerantClerkUserId: string): Promise<boolean> {
  const { data, error } = await dbAdmin
    .from('gerants')
    .select('is_verified')
    .eq('clerk_user_id', gerantClerkUserId)
    .maybeSingle();
  if (error) throw error;
  return Boolean(data?.is_verified);
}

// Les gérants gèrent leurs réservations dès l'inscription, vérifiés ou non :
// un client peut donc toujours ouvrir une conversation avec le gérant d'une
// chambre. Le filtre sur les numéros reste, lui, une règle de protection des
// coordonnées : tant que le gérant n'est pas vérifié, l'échange passe par la
// messagerie de la plateforme plutôt que par un numéro échangé en clair.
const PHONE_IN_MESSAGE_ERROR =
  "Les numéros de téléphone ne sont pas autorisés tant que le gérant n'est pas vérifié : le contact passe par la messagerie de la plateforme.";

// GET /api/messages/conversations — boîte de réception du client connecté
const listConversations = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const authUserId = req.actor?.clerkUserId ?? req.auth?.userId;
    if (!authUserId) return res.status(401).json({ error: 'Non autorisé' });

    const parsedQuery = inboxQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      return res.status(400).json({ error: 'Paramètres invalides' });
    }

    const { data, error } = await dbAdmin.rpc('messages_inbox', {
      p_clerk_user_id: authUserId,
      p_side: 'client',
      p_page: parsedQuery.data.page,
      p_limit: parsedQuery.data.limit,
    });
    if (error) throw error;
    res.json(data);
  } catch (err) {
    next(err);
  }
};

router.get('/conversations', requireProfile('client'), listConversations);
clientRouter.get('/conversations', listConversations);

// GET /api/messages/gerant/conversations — boîte de réception du gérant.
// Tous les gérants avec un profil (y compris non premium) : une conversation
// peut exister vers un gérant vérifié non premium dont la carte hôte affiche
// le bouton Message.
const listGerantConversations = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const authUserId = req.actor?.clerkUserId ?? req.auth?.userId;
    if (!authUserId) return res.status(401).json({ error: 'Non autoris�' });
    const parsedQuery = inboxQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      return res.status(400).json({ error: 'Param�tres invalides' });
    }
    const { data, error } = await dbAdmin.rpc('messages_inbox', {
      p_clerk_user_id: authUserId,
      p_side: 'gerant',
      p_page: parsedQuery.data.page,
      p_limit: parsedQuery.data.limit,
    });
    if (error) throw error;
    res.json(data);
  } catch (err) {
    next(err);
  }
};

router.get('/gerant/conversations', requireProfile('gerant'), listGerantConversations);
gerantRouter.get('/conversations', listGerantConversations);

// GET /api/messages/unread — compteur de non-lus du client connecté (badge
// d'en-tête sur toutes les pages). Léger : une agrégation SQL (RPC
// messages_unread_total), pas la boîte de réception entière.
const unreadCount = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const authUserId = req.actor?.clerkUserId ?? req.auth?.userId;
    if (!authUserId) return res.status(401).json({ error: 'Non autorisé' });

    const { data, error } = await dbAdmin.rpc('messages_unread_total', {
      p_clerk_user_id: authUserId,
      p_side: 'client',
    });
    if (error) throw error;
    res.json({ count: Number(data) || 0 });
  } catch (err) {
    next(err);
  }
};

router.get('/unread', requireProfile('client'), unreadCount);
clientRouter.get('/unread', unreadCount);

// GET /api/messages/gerant/unread — compteur de non-lus du gérant connecté
// (badge de l'onglet Messages de la barre latérale).
const getGerantUnread = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const authUserId = req.actor?.clerkUserId ?? req.auth?.userId;
    if (!authUserId) return res.status(401).json({ error: 'Non autoris�' });
    const { data, error } = await dbAdmin.rpc('messages_unread_total', {
      p_clerk_user_id: authUserId,
      p_side: 'gerant',
    });
    if (error) throw error;
    res.json({ count: Number(data) || 0 });
  } catch (err) {
    next(err);
  }
};

router.get('/gerant/unread', requireProfile('gerant'), getGerantUnread);
gerantRouter.get('/unread', getGerantUnread);

// POST /api/messages/conversations — ouvrir (ou récupérer) la conversation
// du client connecté pour une chambre. Idempotent : le couple
// (room_id, client_id) est unique en base.
const createConversation = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedBody = conversationCreateSchema.safeParse(req.body);
    if (!parsedBody.success) {
      return res.status(400).json({ error: 'Données de conversation invalides' });
    }

    const authUserId = req.actor?.clerkUserId ?? req.auth?.userId;
    if (!authUserId) return res.status(401).json({ error: 'Non autorisé' });

    const { data: client, error: clientError } = await dbAdmin
      .from('clients')
      .select('id, email, nom, prenom')
      .eq('clerk_user_id', authUserId)
      .maybeSingle();
    if (clientError) throw clientError;
    if (!client) return res.status(404).json({ error: 'Profil client introuvable' });

    const { data: room, error: roomError } = await dbAdmin
      .from('rooms')
      .select('id, gerant_id')
      .eq('id', parsedBody.data.room_id)
      .maybeSingle();
    if (roomError) throw roomError;
    if (!room) return res.status(404).json({ error: 'Chambre introuvable' });
    if (!room.gerant_id) {
      return res.status(400).json({ error: 'Cette chambre n\'a pas encore de gérant joignable' });
    }
    const { data: existing, error: existingError } = await dbAdmin
      .from('conversations')
      .select(
        'id, room_id, client_id, gerant_id, client_name, client_email, last_message_at, created_at',
      )
      .eq('room_id', room.id)
      .eq('client_id', authUserId)
      .maybeSingle();
    if (existingError) throw existingError;
    if (existing) return res.json(existing);

    const clientName =
      [client.prenom, client.nom].filter(Boolean).join(' ') ||
      client.email.split('@')[0];

    const { data, error } = await dbAdmin
      .from('conversations')
      .insert({
        id: randomUUID(),
        room_id: room.id,
        client_id: authUserId,
        gerant_id: room.gerant_id,
        client_name: clientName,
        client_email: client.email,
      })
      .select(
        'id, room_id, client_id, gerant_id, client_name, client_email, last_message_at, created_at',
      )
      .single();
    if (error) {
      // Course créative : deux clics simultanés sur « Message » tentent le
      // même INSERT, le second frappe UNIQUE (room_id, client_id) — 23505.
      // On renvoie la conversation déjà créée au lieu d'un 500.
      if (error.code === '23505') {
        const { data: raced } = await dbAdmin
          .from('conversations')
          .select(
            'id, room_id, client_id, gerant_id, client_name, client_email, last_message_at, created_at',
          )
          .eq('room_id', room.id)
          .eq('client_id', authUserId)
          .maybeSingle();
        if (raced) return res.json(raced);
      }
      throw error;
    }
    res.status(201).json(data);
  } catch (err) {
    next(err);
  }
};

router.post('/conversations', messagesWriteLimiter, requireProfile('client'), createConversation);
clientRouter.post('/conversations', messagesWriteLimiter, createConversation);

// GET /api/messages/conversations/:id — métadonnées de la conversation
// (en-tête de fil : titre de la chambre + nom du client pour le gérant).
const getConversation = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = conversationParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return res.status(400).json({ error: 'Identifiant invalide' });
    }
    const authUserId = req.actor?.clerkUserId ?? req.auth?.userId;
    if (!authUserId) return res.status(401).json({ error: 'Non autorisé' });

    const conversation = await findConversation(parsedParams.data.id);
    if (!conversation || !participantRole(conversation, authUserId)) {
      return res.status(404).json({ error: 'Conversation introuvable' });
    }

    const { data: room } = await dbAdmin
      .from('rooms')
      .select('id, title, img, market')
      .eq('id', conversation.room_id)
      .maybeSingle();

    res.json({ ...conversation, room: room ?? null });
  } catch (err) {
    next(err);
  }
};

router.get('/conversations/:id', getConversation);
clientRouter.get('/conversations/:id', getConversation);
gerantRouter.get('/conversations/:id', getConversation);

// GET /api/messages/conversations/:id/messages — page du fil, du plus
// récent au plus ancien (le front inverse pour l'affichage chronologique).
const listConversationMessages = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = conversationParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return res.status(400).json({ error: 'Identifiant invalide' });
    }
    const parsedQuery = messagePageQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      return res.status(400).json({ error: 'Paramètres invalides' });
    }
    const authUserId = req.actor?.clerkUserId ?? req.auth?.userId;
    if (!authUserId) return res.status(401).json({ error: 'Non autorisé' });

    const conversation = await findConversation(parsedParams.data.id);
    if (!conversation || !participantRole(conversation, authUserId)) {
      return res.status(404).json({ error: 'Conversation introuvable' });
    }

    const { page, limit } = parsedQuery.data;
    const from = (page - 1) * limit;
    const { data, error } = await dbAdmin
      .from('messages')
      .select('id, conversation_id, sender_role, body, read_at, created_at')
      .eq('conversation_id', conversation.id)
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(from, from + limit - 1);
    if (error) throw error;
    res.json(data || []);
  } catch (err) {
    next(err);
  }
};

router.get('/conversations/:id/messages', listConversationMessages);
clientRouter.get('/conversations/:id/messages', listConversationMessages);
gerantRouter.get('/conversations/:id/messages', listConversationMessages);

// POST /api/messages/conversations/:id/messages — envoyer un message.
const sendConversationMessage = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = conversationParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return res.status(400).json({ error: 'Identifiant invalide' });
    }
    const parsedBody = messageSendSchema.safeParse(req.body);
    if (!parsedBody.success) {
      return res.status(400).json({ error: 'Message invalide' });
    }
    const authUserId = req.actor?.clerkUserId ?? req.auth?.userId;
    if (!authUserId) return res.status(401).json({ error: 'Non autorisé' });

    const conversation = await findConversation(parsedParams.data.id);
    const role = conversation ? participantRole(conversation, authUserId) : null;
    if (!conversation || !role) {
      return res.status(404).json({ error: 'Conversation introuvable' });
    }

    // Filtre numéro tant que le gérant n'est pas vérifié, des deux côtés :
    // ni le client ni le gérant ne peuvent échanger de coordonnées en clair.
    if (
      !(await isGerantVerified(conversation.gerant_id)) &&
      containsPhoneNumber(parsedBody.data.body)
    ) {
      return res.status(400).json({ error: PHONE_IN_MESSAGE_ERROR });
    }

    const now = new Date().toISOString();
    const { data, error } = await dbAdmin
      .from('messages')
      .insert({
        id: randomUUID(),
        conversation_id: conversation.id,
        sender_role: role,
        body: parsedBody.data.body,
      })
      .select('id, conversation_id, sender_role, body, read_at, created_at')
      .single();
    if (error) throw error;

    const { error: updateError } = await dbAdmin
      .from('conversations')
      .update({ last_message_at: now })
      .eq('id', conversation.id);
    if (updateError) throw updateError;

    // Un message de l'hôte alimente la cloche du client, et un message du
    // client celle du gérant (jamais d'e-mail : la messagerie n'est pas un
    // flux de notifications).
    if (role === 'gerant') {
      void notifyClientNewMessage({
        clientEmail: conversation.client_email,
        roomId: conversation.room_id,
        body: parsedBody.data.body,
      });
    } else {
      void notifyGerantNewMessage({
        gerantId: conversation.gerant_id,
        clientName: conversation.client_name,
        clientEmail: conversation.client_email,
        roomId: conversation.room_id,
        body: parsedBody.data.body,
      });
    }

    res.status(201).json(data);
  } catch (err) {
    next(err);
  }
};

router.post('/conversations/:id/messages', messagesWriteLimiter, sendConversationMessage);
clientRouter.post('/conversations/:id/messages', messagesWriteLimiter, sendConversationMessage);
gerantRouter.post('/conversations/:id/messages', messagesWriteLimiter, sendConversationMessage);

// POST /api/messages/conversations/:id/read — marquer les messages REÇUS
// comme lus (ceux de l'autre participant seulement).
const markConversationRead = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = conversationParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return res.status(400).json({ error: 'Identifiant invalide' });
    }
    const authUserId = req.actor?.clerkUserId ?? req.auth?.userId;
    if (!authUserId) return res.status(401).json({ error: 'Non autorisé' });

    const conversation = await findConversation(parsedParams.data.id);
    const role = conversation ? participantRole(conversation, authUserId) : null;
    if (!conversation || !role) {
      return res.status(404).json({ error: 'Conversation introuvable' });
    }

    const receivedFrom = role === 'client' ? 'gerant' : 'client';
    const { data, error } = await dbAdmin
      .from('messages')
      .update({ read_at: new Date().toISOString() })
      .eq('conversation_id', conversation.id)
      .eq('sender_role', receivedFrom)
      .is('read_at', null)
      .select('id');
    if (error) throw error;
    res.json({ updated: data?.length ?? 0 });
  } catch (err) {
    next(err);
  }
};

router.post('/conversations/:id/read', messagesReadLimiter, markConversationRead);
clientRouter.post('/conversations/:id/read', messagesReadLimiter, markConversationRead);
gerantRouter.post('/conversations/:id/read', messagesReadLimiter, markConversationRead);

export default router;
