import { afterEach, describe, expect, it } from 'vitest';
import {
  DRIVER_DOCUMENT_LABELS,
  DRIVER_DOCUMENT_TYPES,
  documentObjectPath,
  isDriverDocumentType,
  shouldRequeueSuspendedDriver,
  shouldSuspendDriverForDocumentRejection,
  signedDocumentUrl,
} from '../services/driverVerification';

const ORIGINAL_SECRET = process.env.STORAGE_SIGNING_SECRET;

afterEach(() => {
  if (ORIGINAL_SECRET === undefined) delete process.env.STORAGE_SIGNING_SECRET;
  else process.env.STORAGE_SIGNING_SECRET = ORIGINAL_SECRET;
});

describe('driverVerification', () => {
  it('reconnaît les trois types de documents chauffeur', () => {
    expect(DRIVER_DOCUMENT_TYPES).toEqual(['face_photo', 'driver_license', 'carte_grise']);
    expect(isDriverDocumentType('carte_grise')).toBe(true);
    expect(isDriverDocumentType('passport')).toBe(false);
    expect(DRIVER_DOCUMENT_LABELS.carte_grise).toBe('Carte grise du véhicule');
  });

  it('extrait un chemin relatif sûr depuis un file_path Windows ou POSIX', () => {
    expect(documentObjectPath('C:\\app\\storage\\verification-docs\\driver-1\\file.jpg')).toBe(
      'driver-1/file.jpg',
    );
    expect(documentObjectPath('/var/storage/verification-docs/driver-1/file.pdf')).toBe(
      'driver-1/file.pdf',
    );
    expect(documentObjectPath('verification-docs\\driver-1\\file.webp')).toBe(
      'driver-1/file.webp',
    );
  });

  it('rejette les chemins dangereux ou vides', () => {
    expect(documentObjectPath('')).toBeNull();
    expect(documentObjectPath(null)).toBeNull();
    expect(documentObjectPath('verification-docs/../secret.txt')).toBeNull();
    expect(documentObjectPath('verification-docs/a\0b.jpg')).toBeNull();
    expect(documentObjectPath('verification-docs/C:/Windows/system32')).toBeNull();
  });

  it('génère une URL signée avec expiration et signature', () => {
    process.env.STORAGE_SIGNING_SECRET = 'test-secret';
    const url = signedDocumentUrl('C:\\storage\\verification-docs\\driver-1\\doc.pdf', 600);
    expect(url).toContain('/verification-docs/driver-1/doc.pdf?');
    expect(url).toMatch(/[?&]exp=\d+/);
    expect(url).toMatch(/[?&]sig=[a-f0-9]+/);
    expect(signedDocumentUrl(null)).toBeNull();
  });

  it('ne requalifie que les suspensions documentaires au remplacement', () => {
    expect(shouldRequeueSuspendedDriver('suspended', 'document_rejection')).toBe(true);
    expect(shouldRequeueSuspendedDriver('suspended', 'admin')).toBe(false);
    expect(shouldRequeueSuspendedDriver('suspended', null)).toBe(false);
    expect(shouldRequeueSuspendedDriver('verified', 'document_rejection')).toBe(false);
  });

  it('suspend un chauffeur actif/vérifié dont un document est rejeté', () => {
    expect(shouldSuspendDriverForDocumentRejection('active', 'rejected')).toBe(true);
    expect(shouldSuspendDriverForDocumentRejection('verified', 'rejected')).toBe(true);
    expect(shouldSuspendDriverForDocumentRejection('pending_verification', 'rejected')).toBe(false);
    expect(shouldSuspendDriverForDocumentRejection('suspended', 'rejected')).toBe(false);
    expect(shouldSuspendDriverForDocumentRejection('active', 'approved')).toBe(false);
  });
});
