import type { Driver } from './Driver';

export enum VehicleType {
  SEDAN = 'sedan',
  SUV = 'suv',
  VAN = 'van',
  LUXURY = 'luxury',
}

export interface Vehicle {
  id: string;
  brand: string;
  model: string;
  year: number;
  type: VehicleType;
  hasAC: boolean;
  hasWiFi: boolean;
  licensePlate?: string | null;
  photos: string[];
  isActive: boolean;
  driver?: Driver;
  createdAt: Date | string;
  updatedAt: Date | string;
}
