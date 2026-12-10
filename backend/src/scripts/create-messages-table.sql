-- Create messages table for chat functionality
CREATE TABLE IF NOT EXISTS messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    mission_id UUID NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    sender_id UUID NOT NULL,
    sender_type VARCHAR(20) NOT NULL CHECK (sender_type IN ('client', 'driver')),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
    read_at TIMESTAMP WITH TIME ZONE,
    CONSTRAINT fk_client_sender FOREIGN KEY (sender_id) REFERENCES clients(id) ON DELETE CASCADE,
    CONSTRAINT fk_driver_sender FOREIGN KEY (sender_id) REFERENCES drivers(id) ON DELETE CASCADE
);

-- Create index for faster queries
CREATE INDEX IF NOT EXISTS idx_messages_mission_id ON messages(mission_id);
CREATE INDEX IF NOT EXISTS idx_messages_sender_id ON messages(sender_id);
CREATE INDEX IF NOT EXISTS idx_messages_created_at ON messages(created_at);

-- Create index for unread messages
CREATE INDEX IF NOT EXISTS idx_messages_unread ON messages(mission_id, sender_type, read_at) 
WHERE read_at IS NULL;