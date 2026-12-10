-- Autoriser la carte grise comme document de vérification chauffeur
ALTER TABLE driver_verification_documents
  DROP CONSTRAINT IF EXISTS driver_verification_documents_type_check;

ALTER TABLE driver_verification_documents
  ADD CONSTRAINT driver_verification_documents_type_check
  CHECK (type IN ('face_photo', 'driver_license', 'carte_grise'));
