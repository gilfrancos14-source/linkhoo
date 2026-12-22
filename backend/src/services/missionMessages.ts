import { pool } from '../db/pool';

export type MissionMessageRow = {
  id: string;
  content: string;
  sender_type: 'client' | 'driver';
  created_at: string;
  client_first_name?: string | null;
  client_last_name?: string | null;
  driver_first_name?: string | null;
  driver_last_name?: string | null;
};

export async function listMissionMessages(missionId: string): Promise<MissionMessageRow[]> {
  const r = await pool.query(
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
  return r.rows;
}

export async function insertMissionMessage(params: {
  missionId: string;
  content: string;
  senderId: string;
  senderType: 'client' | 'driver';
}) {
  const r = await pool.query(
    `INSERT INTO mission_messages (mission_id, content, sender_id, sender_type)
     VALUES ($1, $2, $3, $4)
     RETURNING id, content, sender_type, created_at`,
    [params.missionId, params.content, params.senderId, params.senderType]
  );
  return r.rows[0] as { id: string; content: string; sender_type: 'client' | 'driver'; created_at: string };
}

export async function markMissionMessagesRead(params: {
  missionId: string;
  readerType: 'client' | 'driver';
  messageId?: string;
}) {
  if (params.messageId) {
    await pool.query(
      `UPDATE mission_messages
          SET read_at = now()
        WHERE id = $1 AND mission_id = $2 AND sender_type != $3 AND read_at IS NULL`,
      [params.messageId, params.missionId, params.readerType]
    );
    return;
  }
  await pool.query(
    `UPDATE mission_messages
        SET read_at = now()
      WHERE mission_id = $1
        AND sender_type != $2
        AND read_at IS NULL`,
    [params.missionId, params.readerType]
  );
}

export async function getUnreadSummaryForDriver(driverId: string) {
  const result = await pool.query(
    `SELECT m.id AS mission_id,
            COALESCE(u.unread_count, 0)::int AS unread_count,
            u.last_message_at
       FROM missions m
       LEFT JOIN (
         SELECT mm.mission_id,
                COUNT(*)::int AS unread_count,
                MAX(mm.created_at) AS last_message_at
           FROM mission_messages mm
          WHERE mm.read_at IS NULL
            AND mm.sender_type = 'client'
            AND mm.mission_id IN (SELECT id FROM missions WHERE driver_id = $1)
          GROUP BY mm.mission_id
       ) u ON u.mission_id = m.id
      WHERE m.driver_id = $1
      ORDER BY (COALESCE(u.unread_count, 0) > 0) DESC, COALESCE(u.last_message_at, m.created_at) DESC`,
    [driverId]
  );
  return result.rows as Array<{ mission_id: string; unread_count: number; last_message_at: string | null }>;
}
