import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  calculateTaxiFare,
  computeTaxiFare,
  estimateRouteLeg,
  getDriverLocationMaxAgeMs,
  getDriverLocationRefetchTimeoutMs,
  getTaxiFareConfig,
  haversineMeters,
  parseDriverLocation,
  type RouteLegEstimate,
} from './taxiPricing';

const ENV_KEYS = [
  'TAXI_PRICE_PER_KM',
  'TAXI_FALLBACK_ROAD_FACTOR',
  'TAXI_FALLBACK_SPEED_KMH',
  'TAXI_PRICE_PER_KM_SN',
  'TAXI_DRIVER_LOCATION_MAX_AGE_MS',
  'TAXI_DRIVER_LOCATION_REFETCH_TIMEOUT_MS',
];

function clearTaxiEnv() {
  for (const key of ENV_KEYS) delete process.env[key];
}

afterEach(() => {
  clearTaxiEnv();
  vi.restoreAllMocks();
});

describe('taxiPricing', () => {
  it('calcule le prix avec la distance d’approche + la distance du trajet', () => {
    const approach: RouteLegEstimate = { distanceMeters: 2000, durationSeconds: 300, source: 'osrm' };
    const trip: RouteLegEstimate = { distanceMeters: 5000, durationSeconds: 600, source: 'osrm' };

    const quote = computeTaxiFare({ approach, trip });

    // 7 km × 500 XOF/km = 3500 XOF (ni frais de base ni tarif minimum)
    expect(quote.approachDistanceMeters).toBe(2000);
    expect(quote.tripDistanceMeters).toBe(5000);
    expect(quote.totalDistanceMeters).toBe(7000);
    expect(quote.distanceFare).toBe(3500);
    expect(quote.price).toBe(3500);
    expect(quote.pricePerKm).toBe(500);
    expect(quote.estimatedDurationMinutes).toBe(15);
    expect(quote.pricingSource).toBe('osrm');
    expect(quote.currency).toBe('XOF');
    expect(quote).not.toHaveProperty('baseFare');
    expect(quote).not.toHaveProperty('minFare');
    expect(quote).not.toHaveProperty('approachFactor');
  });

  it('facture proportionnellement les distances très courtes', () => {
    const quote = computeTaxiFare({
      approach: { distanceMeters: 100, durationSeconds: 10, source: 'osrm' },
      trip: { distanceMeters: 300, durationSeconds: 60, source: 'osrm' },
    });

    // 0,4 km × 500 = 200 XOF
    expect(quote.price).toBe(200);
  });

  it('facture l’approche et le trajet au même prix au km', () => {
    const quote = computeTaxiFare({
      approach: { distanceMeters: 2000, durationSeconds: 120, source: 'osrm' },
      trip: { distanceMeters: 6000, durationSeconds: 480, source: 'osrm' },
    });

    // 8 km × 500 = 4000 XOF
    expect(quote.totalDistanceMeters).toBe(8000);
    expect(quote.price).toBe(4000);
  });

  it('accepte une surcharge de prix au km par marché', () => {
    process.env.TAXI_PRICE_PER_KM_SN = '800';

    expect(getTaxiFareConfig('sn').pricePerKm).toBe(800);
    expect(getTaxiFareConfig('CI').pricePerKm).toBe(500);

    const quote = computeTaxiFare({
      approach: { distanceMeters: 0, durationSeconds: 0, source: 'unavailable' },
      trip: { distanceMeters: 4000, durationSeconds: 300, source: 'osrm' },
      market: 'SN',
    });
    expect(quote.price).toBe(3200);
  });

  it('retombe sur une estimation à vol d’oiseau si OSRM échoue', async () => {
    const provider = {
      route: vi.fn().mockRejectedValue(new Error('OSRM down')),
    };

    const leg = await estimateRouteLeg({ lat: 5.35, lng: -4.01 }, { lat: 5.36, lng: -4.02 }, 'CI', provider);

    const straight = haversineMeters({ lat: 5.35, lng: -4.01 }, { lat: 5.36, lng: -4.02 });
    expect(leg.source).toBe('fallback');
    expect(leg.distanceMeters).toBe(Math.round(straight * 1.3));
    expect(leg.durationSeconds).toBeGreaterThan(0);
  });

  it('utilise les distances OSRM pour l’approche et le trajet', async () => {
    const provider = {
      route: vi
        .fn()
        .mockResolvedValueOnce({ distanceMeters: 4000, durationSeconds: 480, provider: 'osrm', polyline: '', steps: [] })
        .mockResolvedValueOnce({ distanceMeters: 3000, durationSeconds: 360, provider: 'osrm', polyline: '', steps: [] }),
    };

    const quote = await calculateTaxiFare({
      driverLocation: { lat: 5.3, lng: -4.0 },
      pickup: { lat: 5.31, lng: -4.01 },
      destination: { lat: 5.33, lng: -4.03 },
      provider,
    });

    expect(provider.route).toHaveBeenCalledTimes(2);
    expect(quote.tripDistanceMeters).toBe(4000);
    expect(quote.approachDistanceMeters).toBe(3000);
    expect(quote.price).toBe(3500); // 7 km × 500
    expect(quote.pricingSource).toBe('osrm');
  });

  it('gère l’absence de position chauffeur (approche nulle)', async () => {
    const provider = {
      route: vi.fn().mockResolvedValue({ distanceMeters: 5000, durationSeconds: 600, provider: 'osrm', polyline: '', steps: [] }),
    };

    const quote = await calculateTaxiFare({
      driverLocation: null,
      pickup: { lat: 5.31, lng: -4.01 },
      destination: { lat: 5.33, lng: -4.03 },
      provider,
    });

    expect(provider.route).toHaveBeenCalledTimes(1);
    expect(quote.approachDistanceMeters).toBe(0);
    expect(quote.approachSource).toBe('unavailable');
    expect(quote.price).toBe(2500); // 5 km × 500
  });

  it('parse la position chauffeur stockée en JSON', () => {
    expect(parseDriverLocation('{"latitude":5.3,"longitude":-4.0}')).toEqual({ lat: 5.3, lng: -4.0 });
    expect(parseDriverLocation({ lat: 5.3, lng: -4.0 })).toEqual({ lat: 5.3, lng: -4.0 });
    expect(parseDriverLocation('invalid')).toBeNull();
    expect(parseDriverLocation(null)).toBeNull();
  });

  it('configure l’ancienneté maximale de la position et le délai de relance', () => {
    expect(getDriverLocationMaxAgeMs()).toBe(15 * 60 * 1000);
    process.env.TAXI_DRIVER_LOCATION_MAX_AGE_MS = '60000';
    expect(getDriverLocationMaxAgeMs()).toBe(60000);

    expect(getDriverLocationRefetchTimeoutMs()).toBe(5000);
    process.env.TAXI_DRIVER_LOCATION_REFETCH_TIMEOUT_MS = '0';
    expect(getDriverLocationRefetchTimeoutMs()).toBe(0);
    process.env.TAXI_DRIVER_LOCATION_REFETCH_TIMEOUT_MS = '2500';
    expect(getDriverLocationRefetchTimeoutMs()).toBe(2500);
  });
});
