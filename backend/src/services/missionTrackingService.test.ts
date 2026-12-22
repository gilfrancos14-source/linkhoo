import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { haversineMeters, normalizeLocationInput, ingestMissionDriverLocation, getMissionTracking } from './missionTrackingService';

const { mockPoolQuery } = vi.hoisted(() => ({ mockPoolQuery: vi.fn() }));
vi.mock('../db/pool', () => ({ pool: { query: mockPoolQuery } }));

const { mockProviders } = vi.hoisted(() => ({ mockProviders: vi.fn() }));
vi.mock('./routing/providerSelection', () => ({ getConfiguredRoutingProviders: mockProviders }));
vi.mock('./routing/metrics', () => ({
  isQuotaOrRateLimitError: () => false,
  recordRoutingMetric: vi.fn(),
}));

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

describe('ingestMissionDriverLocation quality gates', () => {
  beforeEach(() => {
    mockPoolQuery.mockReset();
    mockProviders.mockReset();
    mockProviders.mockResolvedValue([]);
  });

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
    eta_source: 'google', tracking_updated_at: lastAt, market: 'CI',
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

  it('exposes the ETA source', async () => {
    mockPoolQuery.mockResolvedValue({
      rows: [missionRow(new Date().toISOString())],
    });
    const snapshot = await getMissionTracking('mission-1');
    expect(snapshot.eta.source).toBe('google');

    mockPoolQuery.mockResolvedValue({
      rows: [{ ...missionRow(new Date().toISOString()), route_polyline: null, eta_source: 'estimated' }],
    });
    const estimated = await getMissionTracking('mission-1');
    expect(estimated.eta.source).toBe('estimated');

    mockPoolQuery.mockResolvedValue({
      rows: [{ ...missionRow(new Date().toISOString()), eta_source: 'ors' }],
    });
    const ors = await getMissionTracking('mission-1');
    expect(ors.eta.source).toBe('ors');
  });

  it('ne réécrit pas une route fraîche (pas de fallback haversine à chaque point)', async () => {
    const now = new Date('2026-12-09T12:00:00.000Z');
    const row = {
      ...missionRow(new Date(now.getTime() - 60_000).toISOString()),
      route_updated_at: new Date(now.getTime() - 5_000).toISOString(),
    };
    mockPoolQuery.mockResolvedValue({ rows: [row] });

    await ingestMissionDriverLocation({
      missionId: 'mission-1',
      driverId: 'driver-1',
      location: { lat: 5.351, lng: -4.011, timestamp: now },
      now,
    });

    expect(mockProviders).not.toHaveBeenCalled();
    expect(mockPoolQuery.mock.calls.some(([sql]) => String(sql).includes("eta_source='estimated'"))).toBe(false);
    expect(mockPoolQuery.mock.calls.some(([sql]) => String(sql).includes('SET route_provider=$2'))).toBe(false);
  });

  it('recalcule l’itinéraire de suivi via le premier provider configuré (ORS) et persiste eta_source=ors', async () => {
    const now = new Date('2026-12-09T12:00:00.000Z');
    const row = {
      ...missionRow(new Date(now.getTime() - 60_000).toISOString()),
      route_polyline: null,
      route_distance_m: null,
      route_duration_s: null,
      route_updated_at: null,
    };
    mockPoolQuery.mockResolvedValue({ rows: [row] });
    const orsRoute = vi.fn(async () => ({
      provider: 'ors',
      distanceMeters: 1500,
      durationSeconds: 240,
      polyline: 'ors-poly',
      steps: [],
    }));
    mockProviders.mockResolvedValue([{ name: 'ors', route: orsRoute }]);

    await ingestMissionDriverLocation({
      missionId: 'mission-1',
      driverId: 'driver-1',
      location: { lat: 5.351, lng: -4.011, timestamp: now },
      now,
    });

    expect(orsRoute).toHaveBeenCalledTimes(1);
    const routeUpdate = mockPoolQuery.mock.calls.find(([sql]) => String(sql).includes('SET route_provider=$2'));
    expect(routeUpdate).toBeTruthy();
    expect(String(routeUpdate![0])).toContain('eta_source=$10');
    expect(routeUpdate![1]).toEqual(['mission-1', 'ors', 'ors-poly', 1500, 240, '[]', 240, expect.any(String), 1500, 'ors']);
  });

  it('bascule sur le provider suivant (Google) si ORS échoue', async () => {
    const now = new Date('2026-12-09T12:00:00.000Z');
    const row = {
      ...missionRow(new Date(now.getTime() - 60_000).toISOString()),
      route_polyline: null,
      route_distance_m: null,
      route_duration_s: null,
      route_updated_at: null,
    };
    mockPoolQuery.mockResolvedValue({ rows: [row] });
    const orsRoute = vi.fn(async () => { throw new Error('429 Too Many Requests'); });
    const googleRoute = vi.fn(async () => ({
      provider: 'google',
      distanceMeters: 2200,
      durationSeconds: 300,
      polyline: 'google-poly',
      steps: [],
    }));
    mockProviders.mockResolvedValue([
      { name: 'ors', route: orsRoute },
      { name: 'google', route: googleRoute },
    ]);

    await ingestMissionDriverLocation({
      missionId: 'mission-1',
      driverId: 'driver-1',
      location: { lat: 5.351, lng: -4.011, timestamp: now },
      now,
    });

    expect(orsRoute).toHaveBeenCalledTimes(1);
    expect(googleRoute).toHaveBeenCalledTimes(1);
    const routeUpdate = mockPoolQuery.mock.calls.find(([sql]) => String(sql).includes('SET route_provider=$2'));
    expect(routeUpdate![1]).toEqual(['mission-1', 'google', 'google-poly', 2200, 300, '[]', 300, expect.any(String), 2200, 'google']);
  });

  it('limite le repli haversine à une route réelle existante (borné, marqué estimated)', async () => {
    const now = new Date('2026-12-09T12:00:00.000Z');
    const row = {
      ...missionRow(new Date(now.getTime() - 60_000).toISOString()),
      route_polyline: 'encoded',
      route_distance_m: 1000,
      route_duration_s: 200,
      route_updated_at: new Date(now.getTime() - 60_000).toISOString(),
    };
    mockPoolQuery.mockResolvedValue({ rows: [row] });
    mockProviders.mockResolvedValue([
      { name: 'ors', route: vi.fn(async () => { throw new Error('down'); }) },
    ]);

    await ingestMissionDriverLocation({
      missionId: 'mission-1',
      driverId: 'driver-1',
      location: { lat: 5.35, lng: -4.01, timestamp: now },
      now,
    });

    const etaUpdate = mockPoolQuery.mock.calls.find(([sql]) => String(sql).includes("eta_source='estimated'"));
    expect(etaUpdate).toBeTruthy();
    const params = etaUpdate![1] as any[];
    expect(params[0]).toBe('mission-1');
    expect(params[1]).toBeLessThanOrEqual(200);
    expect(params[3]).toBeLessThanOrEqual(1000);
    expect(mockPoolQuery.mock.calls.some(([sql]) => String(sql).includes('SET route_provider=$2'))).toBe(false);
  });

  it('n’invente pas d’ETA en ligne droite quand aucune route réelle n’existe', async () => {
    const now = new Date('2026-12-09T12:00:00.000Z');
    const row = {
      ...missionRow(new Date(now.getTime() - 60_000).toISOString()),
      route_polyline: null,
      route_distance_m: null,
      route_duration_s: null,
      route_steps: null,
      route_provider: null,
      route_updated_at: null,
      eta_seconds: null,
      eta_at: null,
      remaining_distance_m: null,
      eta_source: null,
    };
    mockPoolQuery.mockResolvedValue({ rows: [row] });
    mockProviders.mockResolvedValue([
      { name: 'ors', route: vi.fn(async () => { throw new Error('down'); }) },
    ]);

    const snapshot = await ingestMissionDriverLocation({
      missionId: 'mission-1',
      driverId: 'driver-1',
      location: { lat: 5.35, lng: -4.01, timestamp: now },
      now,
    });

    expect(snapshot.eta.source).toBe('none');
    expect(mockPoolQuery.mock.calls.some(([sql]) => String(sql).includes("eta_source='estimated'"))).toBe(false);
    expect(mockPoolQuery.mock.calls.some(([sql]) => String(sql).includes('SET route_provider=$2'))).toBe(false);
  });
});
