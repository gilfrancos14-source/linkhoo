-- Distingue une suspension liée aux documents d'une suspension manuelle,
-- dédoublonne les documents historiques et garantit un seul document par
-- type et par chauffeur.

ALTER TABLE drivers
  ADD COLUMN IF NOT EXISTS suspension_source TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'drivers_suspension_source_check'
  ) THEN
    ALTER TABLE drivers
      ADD CONSTRAINT drivers_suspension_source_check
      CHECK (suspension_source IS NULL OR suspension_source IN ('document_rejection', 'admin'));
  END IF;
END $$;

-- Les suspensions existantes sans motif connu restent des suspensions non
-- documentaires par sécurité : elles ne doivent pas être réactivées
-- automatiquement par un nouvel upload.
UPDATE drivers
SET suspension_source = 'admin'
WHERE status = 'suspended' AND suspension_source IS NULL;

-- Conserve la ligne la plus récente par (driver_id, type) avant de poser
-- l'index unique utilisé par les upserts.
DO $$
BEGIN
  WITH ranked AS (
    SELECT id,
           ROW_NUMBER() OVER (
             PARTITION BY driver_id, type
             ORDER BY created_at DESC NULLS LAST, id DESC
           ) AS rn
    FROM driver_verification_documents
    WHERE driver_id IS NOT NULL
  )
  DELETE FROM driver_verification_documents d
  USING ranked r
  WHERE d.id = r.id AND r.rn > 1;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_driver_verification_documents_driver_type
  ON driver_verification_documents (driver_id, type);
