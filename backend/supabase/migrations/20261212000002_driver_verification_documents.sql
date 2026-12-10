-- Compatibilité : table dédiée aux documents des chauffeurs.
-- Sur les bases où l'ancien schéma driver avait fusionné les documents
-- chauffeurs et gérants dans `verification_documents`, les lignes chauffeur
-- sont recopiées ici. Sur une base neuve, la table existe déjà (migration
-- 20240101000000_driver_schema.sql) et ce fichier est un no-op.
CREATE TABLE IF NOT EXISTS driver_verification_documents (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  driver_id TEXT REFERENCES drivers(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('face_photo', 'driver_license')),
  file_path TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  rejection_reason TEXT,
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_driver_verification_documents_driver_id
  ON driver_verification_documents(driver_id);
CREATE INDEX IF NOT EXISTS idx_driver_verification_documents_status
  ON driver_verification_documents(status);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'verification_documents'
      AND column_name = 'driver_id'
  ) THEN
    INSERT INTO driver_verification_documents
      (id, driver_id, type, file_path, status, rejection_reason, reviewed_by, reviewed_at, created_at)
    SELECT id::text, driver_id, type, file_path, status, rejection_reason, reviewed_by, reviewed_at, created_at
    FROM verification_documents
    WHERE driver_id IS NOT NULL
    ON CONFLICT (id) DO NOTHING;
  END IF;
END $$;
