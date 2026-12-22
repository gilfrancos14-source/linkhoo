-- Migration: table dédiée chat mission taxi.
-- Le schéma conversation client/gérant utilise déjà public.messages
-- (conversation_id/sender_role/body). Le chat mission utilise un schéma différent
-- (mission_id/sender_id/sender_type/content), donc table séparée.

CREATE TABLE IF NOT EXISTS public.mission_messages (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  mission_id TEXT NOT NULL REFERENCES public.missions(id) ON DELETE CASCADE,
  sender_id TEXT NOT NULL,
  sender_type TEXT NOT NULL CHECK (sender_type IN ('client', 'driver')),
  content TEXT NOT NULL CHECK (char_length(content) BETWEEN 1 AND 2000),
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mission_messages_mission_created_at
  ON public.mission_messages (mission_id, created_at DESC, id);

CREATE INDEX IF NOT EXISTS idx_mission_messages_mission_unread
  ON public.mission_messages (mission_id)
  WHERE read_at IS NULL AND sender_type = 'client';
