import { request } from '../lib/api';

/**
 * Service taxi (courses) — backend : /api/taxi-bookings.
 */

export interface TaxiVehicle {
  id: string;
  driverId: string;
  driverName: string;
  brand: string;
  model: string;
  year: number;
  type: string;
  hasAc: boolean;
  hasWiFi: boolean;
  licensePlate: string;
  photos: string[];
  currentMissionId: string | null;
}

export interface AvailableVehiclesResponse {
  vehicle?: TaxiVehicle | null;
  vehicles?: TaxiVehicle[];
  estimatedPrice?: number;
}

export interface CreateTaxiMissionInput {
  clientId: string;
  vehicleId: string;
  pickupAddress: string;
  destinationAddress: string;
  pickupTime: string;
  clientPhoneNumber: string;
  airport?: string;
  flightNumber?: string;
  arrivalTime?: string;
  pickupLat?: number | null;
  pickupLng?: number | null;
  destinationLat?: number | null;
  destinationLng?: number | null;
  market?: string;
}

export interface TaxiPaymentSession {
  reference: string;
  checkoutUrl: string;
  redirectUrl?: string;
  checkoutId?: string;
  amount: number;
  currency: string;
  amountXof: number;
  fxRate: number;
  expiresAt: string;
}

export interface CreateTaxiMissionResponse {
  missionId: string;
  estimatedPrice: number;
  vehicle: TaxiVehicle;
  payment?:
    | { state: 'checkout'; session: TaxiPaymentSession }
    | { state: 'unavailable'; reason: 'online_payment_disabled' };
}

/** Véhicules disponibles pour une course (client + créneau + trajet). */
export async function getAvailableVehicles(params: {
  clientId: string;
  pickupTime: string;
  pickupLocation: string;
  destinationLocation: string;
}): Promise<AvailableVehiclesResponse> {
  const qs = new URLSearchParams({
    clientId: params.clientId,
    pickupTime: params.pickupTime,
    pickupLocation: params.pickupLocation,
    destinationLocation: params.destinationLocation,
  });
  return request<AvailableVehiclesResponse>(`/taxi-bookings/available-vehicles?${qs.toString()}`);
}

/** Crée une mission de taxi (et initie le paiement PawaPay purpose `taxi`). */
export async function createTaxiMission(
  input: CreateTaxiMissionInput,
): Promise<CreateTaxiMissionResponse> {
  return request<CreateTaxiMissionResponse>('/taxi-bookings/create-mission', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}
