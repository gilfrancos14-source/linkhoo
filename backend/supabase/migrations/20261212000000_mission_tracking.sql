-- Mission tracking (ETA / route / GPS quality) - additive
ALTER TABLE missions ADD COLUMN IF NOT EXISTS pickup_lat DOUBLE PRECISION;
ALTER TABLE missions ADD COLUMN IF NOT EXISTS pickup_lng DOUBLE PRECISION;
ALTER TABLE missions ADD COLUMN IF NOT EXISTS destination_lat DOUBLE PRECISION;
ALTER TABLE missions ADD COLUMN IF NOT EXISTS destination_lng DOUBLE PRECISION;

ALTER TABLE missions ADD COLUMN IF NOT EXISTS route_provider TEXT;
ALTER TABLE missions ADD COLUMN IF NOT EXISTS route_polyline TEXT;
ALTER TABLE missions ADD COLUMN IF NOT EXISTS route_distance_m INTEGER;
ALTER TABLE missions ADD COLUMN IF NOT EXISTS route_duration_s INTEGER;
ALTER TABLE missions ADD COLUMN IF NOT EXISTS route_steps JSONB;
ALTER TABLE missions ADD COLUMN IF NOT EXISTS route_updated_at TIMESTAMPTZ;

ALTER TABLE missions ADD COLUMN IF NOT EXISTS last_driver_lat DOUBLE PRECISION;
ALTER TABLE missions ADD COLUMN IF NOT EXISTS last_driver_lng DOUBLE PRECISION;
ALTER TABLE missions ADD COLUMN IF NOT EXISTS last_driver_accuracy_m DOUBLE PRECISION;
ALTER TABLE missions ADD COLUMN IF NOT EXISTS last_driver_speed_mps DOUBLE PRECISION;
ALTER TABLE missions ADD COLUMN IF NOT EXISTS last_driver_heading_deg DOUBLE PRECISION;
ALTER TABLE missions ADD COLUMN IF NOT EXISTS last_driver_location_at TIMESTAMPTZ;

ALTER TABLE missions ADD COLUMN IF NOT EXISTS eta_seconds INTEGER;
ALTER TABLE missions ADD COLUMN IF NOT EXISTS eta_at TIMESTAMPTZ;
ALTER TABLE missions ADD COLUMN IF NOT EXISTS remaining_distance_m INTEGER;
ALTER TABLE missions ADD COLUMN IF NOT EXISTS eta_source TEXT;
ALTER TABLE missions ADD COLUMN IF NOT EXISTS tracking_updated_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS mission_location_points (
  id BIGSERIAL PRIMARY KEY,
  mission_id TEXT NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
  driver_id TEXT REFERENCES drivers(id) ON DELETE SET NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  accuracy_m DOUBLE PRECISION,
  speed_mps DOUBLE PRECISION,
  heading_deg DOUBLE PRECISION,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mission_location_points_mission_captured
  ON mission_location_points (mission_id, captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_missions_tracking_status
  ON missions (status, updated_at DESC);
