-- Add mission pickup/destination coordinates for reliable tracking/routing
ALTER TABLE missions
  ADD COLUMN IF NOT EXISTS pickup_lat DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS pickup_lng DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS destination_lat DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS destination_lng DOUBLE PRECISION;

CREATE INDEX IF NOT EXISTS idx_missions_destination_coords
  ON missions (destination_lat, destination_lng)
  WHERE destination_lat IS NOT NULL AND destination_lng IS NOT NULL;
