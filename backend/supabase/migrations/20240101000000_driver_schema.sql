-- Driver Schema for Ilehya Taxi Service

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Drivers table
CREATE TABLE IF NOT EXISTS drivers (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  phone_number TEXT NOT NULL,
  password TEXT NOT NULL,
  address TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_verification' CHECK (status IN ('pending_verification', 'verified', 'suspended', 'active')),
  current_step TEXT NOT NULL DEFAULT 'step_1' CHECK (current_step IN ('step_1', 'step_2', 'step_3', 'completed')),
  balance DECIMAL(10,2) DEFAULT 0,
  is_available BOOLEAN DEFAULT false,
  is_online BOOLEAN DEFAULT false,
  last_location TEXT, -- JSON string with latitude and longitude
  device_token TEXT, -- For push notifications
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

-- Vehicles table
CREATE TABLE IF NOT EXISTS vehicles (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  driver_id TEXT REFERENCES drivers(id) ON DELETE CASCADE,
  brand TEXT NOT NULL,
  model TEXT NOT NULL,
  year INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('sedan', 'suv', 'van', 'luxury')),
  has_ac BOOLEAN DEFAULT false,
  has_wifi BOOLEAN DEFAULT false,
  license_plate TEXT,
  photos TEXT[], -- Array of image file paths
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(driver_id)
);

-- Verification documents table
CREATE TABLE IF NOT EXISTS driver_verification_documents (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  driver_id TEXT REFERENCES drivers(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('face_photo', 'driver_license')),
  file_path TEXT NOT NULL, -- Path to the uploaded file
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  rejection_reason TEXT,
  reviewed_by TEXT, -- Admin ID who reviewed the document
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- Missions table
CREATE TABLE IF NOT EXISTS missions (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  client_id UUID REFERENCES clients(id) ON DELETE CASCADE,
  driver_id TEXT REFERENCES drivers(id) ON DELETE SET NULL,
  pickup_location TEXT NOT NULL, -- JSON string with address and coordinates
  destination_location TEXT NOT NULL, -- JSON string with address and coordinates
  pickup_address TEXT NOT NULL,
  destination_address TEXT NOT NULL,
  price DECIMAL(10,2) NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'in_progress', 'completed', 'cancelled')),
  flight_number TEXT,
  pickup_time TIMESTAMPTZ,
  client_phone_number TEXT,
  airport TEXT,
  arrival_time TIMESTAMPTZ,
  is_paid BOOLEAN DEFAULT false,
  completed_at TIMESTAMPTZ,
  actions TEXT, -- JSON array of actions
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

-- Add indexes for better performance
CREATE INDEX IF NOT EXISTS idx_drivers_email ON drivers(email);
CREATE INDEX IF NOT EXISTS idx_drivers_phone ON drivers(phone_number);
CREATE INDEX IF NOT EXISTS idx_drivers_status ON drivers(status);
CREATE INDEX IF NOT EXISTS idx_vehicles_driver_id ON vehicles(driver_id);
CREATE INDEX IF NOT EXISTS idx_driver_verification_documents_driver_id ON driver_verification_documents(driver_id);
CREATE INDEX IF NOT EXISTS idx_driver_verification_documents_status ON driver_verification_documents(status);
CREATE INDEX IF NOT EXISTS idx_missions_client_id ON missions(client_id);
CREATE INDEX IF NOT EXISTS idx_missions_driver_id ON missions(driver_id);
CREATE INDEX IF NOT EXISTS idx_missions_status ON missions(status);
CREATE INDEX IF NOT EXISTS idx_missions_created_at ON missions(created_at);