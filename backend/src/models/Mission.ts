import type { Driver } from './Driver';
import type { Client } from './Client';

export enum MissionStatus {
  PENDING = 'pending',
  ACCEPTED = 'accepted',
  IN_PROGRESS = 'in_progress',
  COMPLETED = 'completed',
  CANCELLED = 'cancelled',
}

export enum MissionAction {
  PICKUP_CLIENT = 'pickup_client',
  GO_TO_DESTINATION = 'go_to_destination',
}

export interface MissionLogEntry {
  action: MissionAction;
  timestamp: Date | string;
  location?: string;
}

export interface Mission {
  id: string;
  client?: Client;
  driver?: Driver;
  clientId?: string;
  driverId?: string | null;
  pickupLocation: string;
  destinationLocation: string;
  pickupAddress: string;
  destinationAddress: string;
  price: number;
  status: MissionStatus;
  flightNumber?: string | null;
  pickupTime?: Date | string | null;
  clientPhoneNumber?: string | null;
  airport?: string | null;
  arrivalTime?: Date | string | null;
  isPaid: boolean;
  completedAt?: Date | string | null;
  actions?: MissionLogEntry[] | null;
  createdAt: Date | string;
  updatedAt: Date | string;
}
