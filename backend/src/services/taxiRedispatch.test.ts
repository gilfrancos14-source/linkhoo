import { beforeEach, describe, expect, it, vi } from 'vitest';

const { queryMock } = vi.hoisted(() => ({ queryMock: vi.fn() }));
vi.mock('../db/pool', () => ({ pool: { query: queryMock } }));

const { attemptMock } = vi.hoisted(() => ({ attemptMock: vi.fn() }));
vi.mock('./taxiReassignment', () => ({
  MAX_TAXI_DISPATCH_ATTEMPTS: 5,
  attemptTaxiReassignment: attemptMock,
}));

import {
  TAXI_REDISPATCH_BATCH_SIZE,
  TAXI_REDISPATCH_COOLDOWN_SECONDS,
  redispatchUnassignedTaxiMissions,
} from './taxiRedispatch';

function claimedRow(id: string) {
  return {
    id,
    client_id: `client-${id}`,
    market: 'CI',
    pickup_address: 'Plateau',
    destination_address: 'Cocody',
    price: 2000,
    pickup_lat: 5.32,
    pickup_lng: -4.02,
    dispatch_attempts: 1,
  };
}

describe('redispatchUnassignedTaxiMissions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('réclame les missions orphelines avec verrou (SKIP LOCKED) puis tente la réassignation', async () => {
    queryMock.mockResolvedValue({
      rows: [claimedRow('mission-1'), claimedRow('mission-2'), claimedRow('mission-3')],
    });
    attemptMock
      .mockResolvedValueOnce({ reassigned: true, driver: null, driverLabel: 'Awa Traoré' })
      .mockRejectedValueOnce(new Error('matrix down'))
      .mockResolvedValueOnce({ reassigned: false, driver: null, driverLabel: null });

    const result = await redispatchUnassignedTaxiMissions();

    expect(result).toEqual({ scanned: 3, reassigned: 1, missionIds: ['mission-1'] });
    expect(queryMock).toHaveBeenCalledTimes(3);
    const [sql, params] = queryMock.mock.calls[0];
    expect(String(sql)).toContain('FOR UPDATE SKIP LOCKED');
    expect(String(sql)).toContain('m.status = \'pending\'');
    expect(String(sql)).toContain('m.driver_id IS NULL');
    expect(String(sql)).toContain('redispatch_attempted_at');
    expect(String(sql)).toContain('taxi_market_settings');
    expect(params).toEqual([5, TAXI_REDISPATCH_COOLDOWN_SECONDS, TAXI_REDISPATCH_BATCH_SIZE]);
    expect(String(queryMock.mock.calls[1][0])).toContain('dispatch_attempts = COALESCE(dispatch_attempts, 0) + 1');
    expect(queryMock.mock.calls[1][1]).toEqual(['mission-2']);
    expect(String(queryMock.mock.calls[2][0])).toContain('dispatch_attempts = COALESCE(dispatch_attempts, 0) + 1');
    expect(queryMock.mock.calls[2][1]).toEqual(['mission-3']);
    expect(attemptMock).toHaveBeenCalledTimes(3);
    expect(attemptMock).toHaveBeenNthCalledWith(1, {
      mission: claimedRow('mission-1'),
      excludeDriverId: null,
      via: 'redispatch_job',
    });
    expect(attemptMock).toHaveBeenNthCalledWith(3, {
      mission: claimedRow('mission-3'),
      excludeDriverId: null,
      via: 'redispatch_job',
    });
  });

  it('ne fait rien quand aucune mission orpheline n’est à relancer', async () => {
    queryMock.mockResolvedValue({ rows: [] });

    const result = await redispatchUnassignedTaxiMissions();

    expect(result).toEqual({ scanned: 0, reassigned: 0, missionIds: [] });
    expect(attemptMock).not.toHaveBeenCalled();
  });
});
