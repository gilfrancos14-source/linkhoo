import type { Mission } from './Mission';
import type { Vehicle } from './Vehicle';
import type { VerificationDocument } from './VerificationDocument';

export enum DriverStatus {
  PENDING_VERIFICATION = 'pending_verification',
  VERIFIED = 'verified',
  SUSPENDED = 'suspended',
  ACTIVE = 'active',
}

export enum DriverStep {
  STEP_1 = 'step_1',
  STEP_2 = 'step_2',
  STEP_3 = 'step_3',
  COMPLETED = 'completed',
}

/**
 * Forme d'un chauffeur telle qu'elle est lue depuis PostgreSQL.
 * Les décorateurs TypeORM ont été retirés : le projet utilise `pg`/Supabase,
 * pas TypeORM. Ces types restent disponibles pour le code qui manipule les
 * chauffeurs sans dépendance d'exécution supplémentaire.
 */
export interface Driver {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber: string;
  password: string;
  address: string;
  status: DriverStatus;
  currentStep: DriverStep;
  balance: number;
  isAvailable: boolean;
  isOnline: boolean;
  lastLocation?: string | null;
  deviceToken?: string | null;
  vehicle?: Vehicle;
  verificationDocuments?: VerificationDocument[];
  missions?: Mission[];
  createdAt: Date | string;
  updatedAt: Date | string;
}
