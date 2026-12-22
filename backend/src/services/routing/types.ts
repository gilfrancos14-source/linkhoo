export interface LatLng {
  lat: number;
  lng: number;
}

export interface Coordinates {
  lat: number;
  lng: number;
}

export interface RouteStep {
  instruction: string;
  distanceMeters: number;
  durationSeconds: number;
  location: LatLng;
  maneuver?: string;
}

export type RoutingProviderName = 'osrm' | 'google' | 'ors';

export interface RouteResult {
  provider: RoutingProviderName;
  distanceMeters: number;
  durationSeconds: number;
  polyline: string;
  steps: RouteStep[];
  raw?: unknown;
}

export interface RoutingProvider {
  name: RoutingProviderName;
  route(origin: LatLng, destination: LatLng): Promise<RouteResult>;
}
