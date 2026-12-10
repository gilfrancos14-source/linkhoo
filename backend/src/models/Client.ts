import type { Mission } from './Mission';

export enum ClientStatus {
  ACTIVE = 'active',
  SUSPENDED = 'suspended',
}

export interface Client {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber: string;
  password: string;
  status: ClientStatus;
  emailVerified: boolean;
  phoneVerified: boolean;
  deviceToken?: string | null;
  missions?: Mission[];
  createdAt: Date | string;
  updatedAt: Date | string;
}
