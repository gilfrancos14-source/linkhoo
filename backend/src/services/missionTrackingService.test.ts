import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { haversineMeters, normalizeLocationInput, ingestMissionDriverLocation, getMissionTracking } from './missionTrackingService';
import { OsrmRoutingProvider } from './routing/osrmProvider';

const { mockPoolQuery } = vi.hoisted(() => ({ mockPoolQuery: vi.fn() }));
vi.mock('../db/pool', () => ({ pool: { query: mockPoolQuery } }));

describe('missionTrackingService helpers', () => {
  it('haversineMeters returns ~0 for same point', () => {
    const d = haversineMeters({ lat: 5.35, lng: -4.01 }, { lat: 5.35, lng: -4.01 });
    expect(d).toBeLessThan(1);
  });

  it('haversineMeters returns reasonable distance', () => {
    const d = haversineMeters({ lat: 5.348, lng: -4.027 }, { lat: 5.359, lng: -4.008 }); // Abidjan short hop
    expect(d).toBeGreaterThan(1000);
    expect(d).toBeLessThan(5000);
  });

  it('normalizeLocationInput validates coords', () => {
    expect(() => normalizeLocationInput({ lat: 200, lng: 0 })).toThrow();
    expect(() => normalizeLocationInput({ lat: 0, lng: 400 })).toThrow();
  });

  it('normalizeLocationInput normalizes fields', () => {
    const p = normalizeLocationInput({ lat: 5.3, lng: -4.0, accuracy: 12, speed: 10, heading: 450, timestamp: new Date().toISOString() });
    expect(p.lat).toBe(5.3);
    expect(p.lng).toBe(-4.0);
    expect(p.accuracyM).toBe(12);
    expect(p.speedMps).toBe(10);
    expect(p.headingDeg).toBe(90); // 450 % 360
    expect(p.capturedAt).toBeInstanceOf(Date);
  });
});

describe('OsrmRoutingProvider', () => {
  const originalFetch = globalThis.fetch;
  beforeEach(() => {
    process.env.OSRM_BASE_URL = 'http://osrm.test';
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.OSRM_BASE_URL_BJ;
    delete process.env.OSRM_BASE_URL_CI;
  });

  it('parses OSRM route response', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        code: 'Ok',
        routes: [{
          distance: 1234.5,
          duration: 456.2,
          geometry: 'encoded_polyline',
          legs: [{ steps: [{
            distance: 100,
            duration: 20,
            name: 'Rue A',
            maneuver: { type: 'turn', instruction: 'Tourner à droite', location: [-4.01, 5.35] }
          }] }]
        }]
      })
    }) as any;

    const provider = new OsrmRoutingProvider({ baseUrl: 'http://osrm.test', timeoutMs: 1000 });
    const route = await provider.route({ lat: 5.35, lng: -4.01 }, { lat: 5.36, lng: -4.02 });

    expect(route.provider).toBe('osrm');
    expect(route.distanceMeters).toBe(1235);
    expect(route.durationSeconds).toBe(456);
    expect(route.polyline).toBe('encoded_polyline');
    expect(route.steps).toHaveLength(1);
    expect(route.steps[0].instruction).toContain('Tourner');
    expect(route.steps[0].location.lat).toBe(5.35);
    expect(route.steps[0].location.lng).toBe(-4.01);
  });

  it('throws on OSRM error response', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ code: 'NoRoute', routes: [] })
    }) as any;
    const provider = new OsrmRoutingProvider({ baseUrl: 'http://osrm.test', timeoutMs: 1000 });
    await expect(provider.route({ lat: 0, lng: 0 }, { lat: 1, lng: 1 })).rejects.toThrow(/NoRoute/);
  });

  it('utilise l’URL propre au marché quand elle existe', async () => {
    process.env.OSRM_BASE_URL_BJ = 'http://osrm-bj.test';
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ code: 'Ok', routes: [{ distance: 10, duration: 2, geometry: 'x', legs: [] }] }),
    });
    globalThis.fetch = fetchSpy as any;

    const provider = new OsrmRoutingProvider({ market: 'BJ', timeoutMs: 1000 });
    await provider.route({ lat: 6.36, lng: 2.42 }, { lat: 6.49, lng: 2.6 });

    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('http://osrm-bj.test/route/v1/driving/2.42,6.36;2.6,6.49'),
      expect.anything(),
    );
  });

  it('retombe sur OSRM_BASE_URL si le marché n’a pas d’URL dédiée', async () => {
    process.env.OSRM_BASE_URL_CI = '';
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ code: 'Ok', routes: [{ distance: 10, duration: 2, geometry: 'x', legs: [] }] }),
    });
    globalThis.fetch = fetchSpy as any;

    const provider = new OsrmRoutingProvider({ market: 'CI', timeoutMs: 1000 });
    await provider.route({ lat: 5.35, lng: -4.01 }, { lat: 5.36, lng: -4.02 });

    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('http://osrm.test/route/v1/driving/-4.01,5.35;-4.02,5.36'),
      expect.anything(),
    );
  });
});

describe('ingestMissionDriverLocation quality gates', () => {
  beforeEach(() => mockPoolQuery.mockReset());

  const missionRow = (lastAt: string) => ({
    id: 'mission-1', driver_id: 'driver-1', client_id: 'client-1', status: 'in_progress',
    pickup_location: JSON.stringify({ lat: 5.35, lng: -4.01 }),
    destination_location: JSON.stringify({ lat: 5.36, lng: -4.02 }),
    destination_lat: 5.36, destination_lng: -4.02, pickup_lat: 5.35, pickup_lng: -4.01,
    route_polyline: 'encoded', route_distance_m: 1000, route_duration_s: 200,
    route_steps: [], route_updated_at: new Date().toISOString(),
    last_driver_lat: 5.35, last_driver_lng: -4.01, last_driver_accuracy_m: 8,
    last_driver_speed_mps: 5, last_driver_heading_deg: 90, last_driver_location_at: lastAt,
    eta_seconds: 100, eta_at: new Date().toISOString(), remaining_distance_m: 800,
    eta_source: 'osrm', tracking_updated_at: lastAt, market: 'CI',
  });

  it('ignores a GPS point older than the stored one (regression)', async () => {
    const now = new Date('2026-12-09T12:00:00.000Z');
    const future = new Date(now.getTime() + 60_000).toISOString();
    mockPoolQuery.mockResolvedValue({ rows: [missionRow(future)] });

    await ingestMissionDriverLocation({
      missionId: 'mission-1',
      driverId: 'driver-1',
      location: { lat: 5.34, lng: -4.02, timestamp: now },
      now,
    });

    const writes = mockPoolQuery.mock.calls.filter((call: any[]) =>
      String(call[0]).includes('UPDATE missions') || String(call[0]).includes('mission_location_points')
    );
    expect(writes).toHaveLength(0);
  });

  it('exposes the ETA source instead of always claiming OSRM', async () => {
    mockPoolQuery.mockResolvedValue({
      rows: [missionRow(new Date().toISOString())],
    });
    const snapshot = await getMissionTracking('mission-1');
    expect(snapshot.eta.source).toBe('osrm');

    mockPoolQuery.mockResolvedValue({
      rows: [{ ...missionRow(new Date().toISOString()), route_polyline: null, eta_source: 'estimated' }],
    });
    const estimated = await getMissionTracking('mission-1');
    expect(estimated.eta.source).toBe('estimated');
  });
});
