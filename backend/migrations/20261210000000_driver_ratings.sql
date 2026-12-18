-- Driver ratings (taxi) : notation du chauffeur par le client après une mission.

CREATE TABLE IF NOT EXISTS driver_ratings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mission_id TEXT NOT NULL UNIQUE REFERENCES missions(id) ON DELETE CASCADE,
  driver_id TEXT NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
  client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  note SMALLINT NOT NULL CHECK (note BETWEEN 1 AND 5),
  commentaire TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_driver_ratings_driver ON driver_ratings (driver_id);
CREATE INDEX IF NOT EXISTS idx_driver_ratings_mission ON driver_ratings (mission_id);
CREATE INDEX IF NOT EXISTS idx_driver_ratings_created_at ON driver_ratings (created_at);
