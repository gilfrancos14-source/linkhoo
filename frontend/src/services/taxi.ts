import { request } from '../lib/api';

/**
 * Service taxi (courses) — backend : /api/taxi-bookings.
 */

/**
 * Source du calcul tarifaire, alignée sur le backend (`TaxiFareQuote.pricingSource`).
 *  - 'google'    : Google Routes API ;
 *  - 'ors'       : OpenRouteService (URL actuelle api.heigit.org) ;
 *  - 'osrm'      : valeur historique (ancien endpoint ORS / OSRM) ;
 *  - 'fallback'  : estimation locale (aucun provider utilisé) ;
 *  - 'mixed'     : approche et trajet issus de providers différents ;
 *  - 'unavailable': distance indisponible (jamais pour `pricingSource` d'un devis,
 *                   uniquement pour les jambes isolées `approachSource`/`tripSource`).
 */
export type TaxiPricingSource = 'google' | 'ors' | 'osrm' | 'fallback' | 'mixed' | 'unavailable';

export interface TaxiPricingQuote {
  currency: 'XOF';
  price: number;
  estimatedDurationMinutes: number;
  pricePerKm: number;
  distanceFare: number;
  approachDistanceMeters: number;
  tripDistanceMeters: number;
  totalDistanceMeters: number;
  approachDurationSeconds: number;
  tripDurationSeconds: number;
  totalDurationSeconds: number;
  pricingSource: Exclude<TaxiPricingSource, 'unavailable'>;
  approachSource: TaxiPricingSource;
  tripSource: TaxiPricingSource;
}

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
  /** Marché (pays) du chauffeur : détermine le marché de la mission créée. */
  market?: string | null;
  estimatedPrice?: number | null;
  estimatedDurationMinutes?: number | null;
  pricing?: TaxiPricingQuote | null;
  approachDistanceMeters?: number;
  tripDistanceMeters?: number;
  totalDistanceMeters?: number;
}

export interface AvailableVehiclesResponse {
  vehicle?: TaxiVehicle | null;
  vehicles?: TaxiVehicle[];
  availableVehicles?: TaxiVehicle[];
  estimatedPrice?: number | null;
  estimatedDurationMinutes?: number | null;
  pricing?: TaxiPricingQuote | null;
}

export interface TaxiJourneyParams {
  pickupLat?: number | null;
  pickupLng?: number | null;
  destinationLat?: number | null;
  destinationLng?: number | null;
  roomId?: string | null;
  reservationId?: string | null;
  market?: string | null;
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
  roomId?: string | null;
  reservationId?: string | null;
  market?: string;
  /** 'with_reservation' (défaut) lie la course à un séjour ; 'standalone' permet une course sans logement. */
  mode?: 'standalone' | 'with_reservation';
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

/**
 * État du règlement d'une course :
 *  - awaiting_acceptance : le chauffeur n'a pas encore accepté (prix estimé) ;
 *  - checkout : prix définitif fixé, session PawaPay à régler ;
 *  - paid : course réglée ;
 *  - unavailable : paiement en ligne indisponible sur ce marché.
 */
export type TaxiMissionPaymentState =
  | { state: 'checkout'; session: TaxiPaymentSession }
  | { state: 'awaiting_acceptance' }
  | { state: 'paid' }
  | { state: 'unavailable'; reason: 'online_payment_disabled' };

export type TaxiMissionStatus = 'pending' | 'accepted' | 'in_progress' | 'completed' | 'cancelled';

export interface TaxiRefundSummary {
  state: 'none' | 'requested' | 'processing' | 'succeeded' | 'failed' | 'manual_required';
  reason?: string;
  refundId?: string | null;
}

export interface TaxiMissionSummary {
  missionId: string;
  status: TaxiMissionStatus;
  price: number;
  priceFinalized: boolean;
  isPaid: boolean;
  canPay: boolean;
  pickupAddress: string;
  destinationAddress: string;
  /** Téléphone du client saisi à la réservation (repli : profil client). */
  clientPhoneNumber?: string | null;
  approachDistanceMeters: number | null;
  tripDistanceMeters: number | null;
  totalDistanceMeters: number | null;
  pricingSource: string | null;
  pricing: TaxiPricingQuote | null;
  driver: { id: string; name: string } | null;
  vehicle: { brand: string; model: string | null; licensePlate: string | null } | null;
  payment: { state: 'checkout'; session: TaxiPaymentSession } | null;
  refund?: TaxiRefundSummary | null;
  createdAt: string;
}

export interface CreateTaxiMissionResponse {
  missionId: string;
  estimatedPrice: number;
  estimatedDurationMinutes?: number;
  pricing?: TaxiPricingQuote | null;
  approachDistanceMeters?: number;
  tripDistanceMeters?: number;
  totalDistanceMeters?: number;
  priceFinalized?: boolean;
  vehicle: TaxiVehicle;
  payment?: TaxiMissionPaymentState;
}

function appendJourneyParams(qs: URLSearchParams, params: TaxiJourneyParams) {
  if (params.pickupLat != null && params.pickupLng != null) {
    qs.set('pickupLat', String(params.pickupLat));
    qs.set('pickupLng', String(params.pickupLng));
  }
  if (params.destinationLat != null && params.destinationLng != null) {
    qs.set('destinationLat', String(params.destinationLat));
    qs.set('destinationLng', String(params.destinationLng));
  }
  if (params.roomId) qs.set('roomId', params.roomId);
  if (params.reservationId) qs.set('reservationId', params.reservationId);
  if (params.market) qs.set('market', params.market);
}

/**
 * Véhicules disponibles pour une course (créneau + trajet).
 * Endpoint public : la page `/taxi` permet de choisir un véhicule avant
 * connexion (le compte client n'est requis qu'à la création de la mission).
 */
export async function getAvailableVehicles(params: {
  clientId?: string;
  pickupTime: string;
  pickupLocation: string;
  destinationLocation: string;
} & TaxiJourneyParams): Promise<AvailableVehiclesResponse> {
  const qs = new URLSearchParams({
    pickupTime: params.pickupTime,
    pickupLocation: params.pickupLocation,
    destinationLocation: params.destinationLocation,
  });
  if (params.clientId) qs.set('clientId', params.clientId);
  appendJourneyParams(qs, params);
  return request<AvailableVehiclesResponse>(`/public/taxi/vehicles?${qs.toString()}`, {
    public: true,
  });
}

/** Crée une mission de taxi (et initie le paiement PawaPay purpose `taxi`). */
export interface GeocodeResult {
  label: string;
  lat: number;
  lng: number;
}

/** Recherche d'adresse (géocodage) pour la réservation taxi. */
export async function searchGeocode(q: string, countrycodes?: string): Promise<GeocodeResult[]> {
  const qs = new URLSearchParams({ q, limit: '5' });
  if (countrycodes) qs.set('countrycodes', countrycodes);
  const res = await request<{ results?: GeocodeResult[] }>(`/geocode/search?${qs.toString()}`);
  return res.results ?? [];
}

/** Résout un lien Google Maps en adresse + coordonnées. */
export async function resolveMapLink(url: string): Promise<GeocodeResult | null> {
  const qs = new URLSearchParams({ url });
  const res = await request<{ result?: GeocodeResult }>(`/geocode/resolve-map-link?${qs.toString()}`);
  return res.result ?? null;
}

/** Détails d'un véhicule taxi. */
export async function getTaxiVehicleDetail(params: {
  vehicleId: string;
  clientId: string;
} & TaxiJourneyParams): Promise<{
  vehicle: any;
  estimatedPrice?: number | null;
  estimatedDurationMinutes?: number | null;
  pricing?: TaxiPricingQuote | null;
  approachDistanceMeters?: number;
  tripDistanceMeters?: number;
  totalDistanceMeters?: number;
}> {
  const qs = new URLSearchParams({ clientId: params.clientId });
  appendJourneyParams(qs, params);
  return request(`/client/taxi/vehicles/${encodeURIComponent(params.vehicleId)}?${qs.toString()}`);
}

export async function createTaxiMission(
  input: CreateTaxiMissionInput,
): Promise<CreateTaxiMissionResponse> {
  return request<CreateTaxiMissionResponse>('/client/taxi/missions', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

/** Suivi d'une course : statut, prix définitif et session de paiement. */
export async function getTaxiMissionSummary(missionId: string): Promise<TaxiMissionSummary> {
  return request<TaxiMissionSummary>(
    `/client/taxi/missions/${encodeURIComponent(missionId)}/summary`,
  );
}

/** Course liée à une réservation de séjour (bandeau "Taxi réservé"). */
export interface ClientMissionRow {
  id: string;
  status: TaxiMissionStatus;
  pickup_address: string;
  destination_address: string;
  price: string | number;
  is_paid: boolean;
  price_finalized_at: string | null;
  created_at: string;
  completed_at: string | null;
  pickup_time: string | null;
  reservation_id: string | null;
  vehicle_id: string | null;
  client_phone_number: string | null;
  driver_first_name: string | null;
  driver_last_name: string | null;
  brand: string | null;
  model: string | null;
  license_plate: string | null;
}

/** Missions d'un client, filtrables par réservation de séjour. */
export async function getClientMissions(
  clientId: string,
  reservationId?: string | null,
): Promise<ClientMissionRow[]> {
  const qs = new URLSearchParams({ clientId });
  if (reservationId) qs.set('reservationId', reservationId);
  const res = await request<{ missions?: ClientMissionRow[] }>(
    `/client/taxi/missions?${qs.toString()}`,
  );
  return res.missions ?? [];
}

/**
 * Crée (ou réutilise) la session PawaPay de la course. À appeler une fois le
 * prix définitif connu (chauffeur accepté) ; le backend refuse avant.
 */
export async function createTaxiMissionPaymentSession(
  missionId: string,
): Promise<{ state: 'checkout'; session: TaxiPaymentSession } | { state: 'paid' }> {
  return request<{ state: 'checkout'; session: TaxiPaymentSession } | { state: 'paid' }>(
    `/client/taxi/missions/${encodeURIComponent(missionId)}/payment-session`,
    { method: 'POST' },
  );
}

/** Annule une course côté client (remboursement auto si déjà payée). */
export async function cancelTaxiMission(missionId: string): Promise<{
  success: boolean;
  status: string;
  message?: string;
  refund?: TaxiRefundSummary;
}> {
  return request(`/client/taxi/missions/${encodeURIComponent(missionId)}/cancel`, {
    method: 'PATCH',
  });
}
