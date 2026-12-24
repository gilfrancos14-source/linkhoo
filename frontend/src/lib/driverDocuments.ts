import type { AdminDriverDocType, AdminDriverDocument } from './adminApi';

export const DRIVER_DOC_LABELS: Record<AdminDriverDocType | string, string> = {
  face_photo: 'Photo de profil',
  driver_license: 'Permis de conduire',
  carte_grise: 'Carte grise du véhicule',
};

export function driverDocumentLabel(type: string): string {
  return DRIVER_DOC_LABELS[type] || type;
}

export function isPdfDocument(
  doc: Pick<AdminDriverDocument, 'file_path' | 'signedUrl'> | { file_path?: string | null; signedUrl?: string | null },
): boolean {
  const target = (doc.signedUrl || doc.file_path || '').split('?')[0].toLowerCase();
  return target.endsWith('.pdf');
}

/** Événement fenêtre émis après un arbitrage documentaire pour rafraîchir le badge. */
export const DRIVER_DOCS_CHANGED_EVENT = 'admin:driver-docs-changed';

export function notifyDriverDocsChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(DRIVER_DOCS_CHANGED_EVENT));
  }
}
