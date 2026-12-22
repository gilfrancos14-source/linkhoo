const env = vi.hoisted(() => {
  process.env.DRIVER_JWT_SECRET = 'driver-missions-list-test-secret';
  return {};
});
void env;

import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { chauffeurMissionsRouter } from '../routes/drivers';
import { pool } from '../db/pool';
import { createToken } from '../utils/jwt';
import { buildTestApp } from '../testHelpers/supertestApp';

vi.mock('../db/pool', () => ({
  pool: { query: vi.fn() },
  getPool: vi.fn(),
  query: vi.fn(),
  closePool: vi.fn(),
  shutdownPool: vi.fn(),
}));

vi.mock('../services/taxiMissionExpiry', () => ({
  expireStalePendingMissions: vi.fn().mockResolvedValue({ expired: 0, missionIds: [] }),
}));

vi.mock('../services/notifications', () => ({ sendNotification: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../services/clientNotifications', () => ({
  notifyClientTaxiAccepted: vi.fn().mockResolvedValue(true),
  notifyClientTaxiReassigned: vi.fn().mockResolvedValue(true),
  notifyClientTaxiNoDriver: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/locationTracking', () => ({
  getTrackingService: () => ({ broadcastToClient: vi.fn(), removeSubscriptionForMission: vi.fn(), broadcastToDriver: vi.fn(), requestDriverLocation: vi.fn() }),
}));

const app = buildTestApp('/api/chauffeur/missions', chauffeurMissionsRouter);
const queryMock = vi.mocked(pool.query);
const DRIVER_ID = 'driver-1';
const driverBearer = () => `Bearer ${createToken({ id: DRIVER_ID, role: 'driver' })}`;

describe('GET /api/chauffeur/missions (history pagination/counts)', () => {
  beforeEach(() => {
    queryMock.mockReset();
  });

  it('returns missions and counts (backward compatible shape)', async () => {
    queryMock.mockImplementation(async (text: string) => {
      if (text.includes('FROM missions m') && text.includes('JOIN clients c')) {
        return {
          rows: [
            { id: 'm1', status: 'completed', created_at: '2026-01-02T10:00:00.000Z', history_sort_at: '2026-01-02T10:00:00.000Z' },
            { id: 'm2', status: 'cancelled', cancelled_reason: 'client_cancelled', created_at: '2026-01-01T10:00:00.000Z', history_sort_at: '2026-01-01T10:00:00.000Z' },
          ],
          rowCount: 2,
        } as never;
      }
      if (text.includes('COUNT(*) FILTER')) {
        return { rows: [{ completed: 1, cancelled: 1, expired: 2 }], rowCount: 1 } as never;
      }
      return { rows: [], rowCount: 0 } as never;
    });

    const res = await request(app).get('/api/chauffeur/missions').set('Authorization', driverBearer());
    expect(res.status).toBe(200);
    expect(res.body.missions).toHaveLength(2);
    expect(res.body.missions[0]).not.toHaveProperty('history_sort_at');
    expect(res.body.counts).toEqual({ completed: 1, cancelled: 1, expired: 2 });
    expect(res.body.nextCursor).toBeUndefined();
  });

  it('applies bucket filter and returns pagination cursor when limit is set', async () => {
    queryMock.mockImplementation(async (text: string, params?: any[]) => {
      if (text.includes('FROM missions m') && text.includes('JOIN clients c')) {
        // Simulate limit+1 rows
        return {
          rows: [
            { id: 'm3', status: 'cancelled', cancelled_reason: 'payment_timeout', created_at: '2026-01-03T10:00:00.000Z', history_sort_at: '2026-01-03T10:00:00.000Z' },
            { id: 'm2', status: 'cancelled', cancelled_reason: 'expired', created_at: '2026-01-02T10:00:00.000Z', history_sort_at: '2026-01-02T10:00:00.000Z' },
          ],
          rowCount: 2,
        } as never;
      }
      if (text.includes('COUNT(*) FILTER')) {
        return { rows: [{ completed: 0, cancelled: 0, expired: 3 }], rowCount: 1 } as never;
      }
      return { rows: [], rowCount: 0 } as never;
    });

    const res = await request(app)
      .get('/api/chauffeur/missions?bucket=expired&limit=1')
      .set('Authorization', driverBearer());

    expect(res.status).toBe(200);
    expect(res.body.missions).toHaveLength(1);
    expect(res.body.missions[0].id).toBe('m3');
    expect(res.body.hasMore).toBe(true);
    expect(typeof res.body.nextCursor).toBe('string');
    expect(res.body.counts.expired).toBe(3);

    const firstCall = queryMock.mock.calls.find((c) => String(c[0]).includes('FROM missions m') && String(c[0]).includes('JOIN clients c'));
    expect(String(firstCall?.[0])).toContain("m.status = 'cancelled'");
    expect(String(firstCall?.[0])).toContain('ILIKE');
    expect(firstCall?.[1]).toEqual(expect.arrayContaining([DRIVER_ID, ['expired', 'timeout', 'mission_timeout', 'dispatch_timeout', 'payment_timeout'], 2]));
  });
});
