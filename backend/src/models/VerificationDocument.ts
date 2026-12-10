import type { Driver } from './Driver';

export enum DocumentType {
  FACE_PHOTO = 'face_photo',
  DRIVER_LICENSE = 'driver_license',
}

export enum VerificationStatus {
  PENDING = 'pending',
  APPROVED = 'approved',
  REJECTED = 'rejected',
}

export interface VerificationDocument {
  id: string;
  type: DocumentType;
  filePath: string;
  status: VerificationStatus;
  rejectionReason?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: Date | string | null;
  driver?: Driver;
  createdAt: Date | string;
}
