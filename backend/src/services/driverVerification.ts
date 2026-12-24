import { getSignedObjectUrl } from '../db/storage';

export const DRIVER_DOCUMENT_TYPES = ['face_photo', 'driver_license', 'carte_grise'] as const;
export type DriverDocumentType = (typeof DRIVER_DOCUMENT_TYPES)[number];

export const DRIVER_DOCUMENT_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const;

export const DRIVER_DOCUMENT_LABELS: Record<DriverDocumentType, string> = {
  face_photo: 'Photo du chauffeur',
  driver_license: 'Permis de conduire',
  carte_grise: 'Carte grise du véhicule',
};

export function isDriverDocumentType(value: unknown): value is DriverDocumentType {
  return typeof value === 'string' && (DRIVER_DOCUMENT_TYPES as readonly string[]).includes(value);
}

/**
 * Chemin relatif dans le bucket `verification-docs` à partir du file_path
 * stocké (relatif ou absolu, Windows ou POSIX).
 */
export function documentObjectPath(filePath: string | null | undefined): string | null {
  if (typeof filePath !== 'string' || !filePath) return null;
  const normalized = filePath.replace(/\\/g, '/');
  const marker = 'verification-docs/';
  const idx = normalized.lastIndexOf(marker);
  const rel = idx >= 0 ? normalized.slice(idx + marker.length) : normalized.replace(/^\/+/, '');
  if (!rel || rel.includes('\0') || /^[A-Za-z]:\//.test(rel)) return null;
  if (rel.split('/').some((segment) => !segment || segment === '..')) return null;
  return rel;
}

/** URL signée HMAC pour prévisualiser un document de vérification. */
export function signedDocumentUrl(
  filePath: string | null | undefined,
  ttlSeconds = 3600,
): string | null {
  if (!filePath) return null;
  const rel = documentObjectPath(filePath);
  if (!rel) return null;
  try {
    return getSignedObjectUrl('verification-docs', rel, ttlSeconds);
  } catch (error) {
    console.warn('Signed driver document URL generation failed:', error);
    return null;
  }
}

/**
 * Un chauffeur suspendu pour motif documentaire repasse en vérification dès
 * qu'il transmet un document. Une suspension manuelle (ou de motif inconnu)
 * reste active jusqu'à décision de l'équipe.
 */
export function shouldRequeueSuspendedDriver(
  status: string | null | undefined,
  suspensionSource: string | null | undefined,
): boolean {
  return status === 'suspended' && suspensionSource === 'document_rejection';
}

/**
 * Rejeter un document d'un chauffeur vérifié/actif le suspend pour motif
 * documentaire. Un chauffeur déjà en attente ou suspendu conserve son statut.
 */
export function shouldSuspendDriverForDocumentRejection(
  driverStatus: string | null | undefined,
  reviewStatus: string | null | undefined,
): boolean {
  return (
    reviewStatus === 'rejected' &&
    (driverStatus === 'verified' || driverStatus === 'active')
  );
}
