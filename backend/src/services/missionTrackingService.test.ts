import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { haversineMeters, normalizeLocationInput, ingestMissionDriverLocation, getMissionTracking } from './missionTrackingService';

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
  });
});
