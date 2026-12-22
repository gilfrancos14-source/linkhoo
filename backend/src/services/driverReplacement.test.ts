import { beforeEach, describe, expect, it, vi } from 'vitest';

const { queryMock } = vi.hoisted(() => ({ queryMock: vi.fn() }));
vi.mock('../db/pool', () => ({ pool: { query: queryMock } }));

const { matrixMock } = vi.hoisted(() => ({ matrixMock: vi.fn() }));
vi.mock('./orsMatrix', () => ({ orsMatrix: matrixMock }));

import { findReplacementDriver, formatReplacementDriverLabel } from './driverReplacement';

const pickup = { lat: 6.3703, lng: 2.3912 };

function rowsWith(result: { rows: any[] }) {
  queryMock.mockResolvedValue(result);
}

const baseParams = {
  missionId: 'mission-1',
  excludeDriverId: 'driver-0',
  market: 'BJ',
  pickupLat: pickup.lat,
  pickupLng: pickup.lng,
};

describe('findReplacementDriver', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('choisit le chauffeur avec l’ETA routière Matrix la plus courte', async () => {
    const far = { vehicle_id: 'v-far', driver_id: 'driver-far', last_location: { lat: 6.5, lng: 2.6 } };
    const near = { vehicle_id: 'v-near', driver_id: 'driver-near', last_location: { lat: 6.371, lng: 2.392 } };
    const noLocation = { vehicle_id: 'v-noloc', driver_id: 'driver-noloc', last_location: null };
    rowsWith({ rows: [far, near, noLocation] });
    matrixMock.mockResolvedValue({
      durationsSeconds: [[900], [120]],
      distancesMeters: [[9000], [800]],
    });

    const chosen = await findReplacementDriver(baseParams);

    expect(chosen?.driver_id).toBe('driver-near');
    expect(matrixMock).toHaveBeenCalledTimes(1);
    expect(matrixMock).toHaveBeenCalledWith(
      [pickup, far.last_location, near.last_location],
      { sources: [1, 2], destinations: [0], market: 'BJ' },
    );
  });

  it('retombe sur l’ordre de la requête (sans haversine) si Matrix échoue', async () => {
    const first = { vehicle_id: 'v-1', driver_id: 'driver-1', last_location: { lat: 6.5, lng: 2.6 } };
    const second = { vehicle_id: 'v-2', driver_id: 'driver-2', last_location: { lat: 6.371, lng: 2.392 } };
    rowsWith({ rows: [first, second] });
    matrixMock.mockResolvedValue(null);

    const chosen = await findReplacementDriver(baseParams);

    expect(chosen?.driver_id).toBe('driver-1');
  });

  it('n’appelle pas Matrix pour un candidat unique et privilégie un chauffeur localisé', async () => {
    const noLocation = { vehicle_id: 'v-noloc', driver_id: 'driver-noloc', last_location: null };
    const located = { vehicle_id: 'v-loc', driver_id: 'driver-loc', last_location: { lat: 6.371, lng: 2.392 } };
    rowsWith({ rows: [noLocation, located] });

    const chosen = await findReplacementDriver(baseParams);

    expect(chosen?.driver_id).toBe('driver-loc');
    expect(matrixMock).not.toHaveBeenCalled();

    rowsWith({ rows: [located] });
    await expect(findReplacementDriver(baseParams)).resolves.toEqual(located);
    expect(matrixMock).not.toHaveBeenCalled();
  });

  it('retourne null sans candidat éligible', async () => {
    rowsWith({ rows: [] });
    await expect(findReplacementDriver(baseParams)).resolves.toBeNull();
    expect(matrixMock).not.toHaveBeenCalled();
  });

  it('sélectionne les détails véhicule pour notifier le client et formate le libellé', async () => {
    const candidate = {
      vehicle_id: 'v-1',
      driver_id: 'driver-1',
      first_name: 'Awa',
      last_name: 'Traoré',
      brand: 'Toyota',
      model: 'Corolla',
      license_plate: 'AB-123-CD',
      last_location: { lat: 6.371, lng: 2.392 },
    };
    rowsWith({ rows: [candidate] });

    const chosen = await findReplacementDriver({ ...baseParams, excludeDriverId: null });

    expect(String(queryMock.mock.calls[0][0])).toContain('v.brand, v.model, v.license_plate');
    expect(queryMock.mock.calls[0][1]).toEqual(['mission-1', null, 'BJ']);
    expect(chosen).toEqual(candidate);
    expect(formatReplacementDriverLabel(chosen!)).toBe('Awa Traoré — Toyota Corolla (AB-123-CD)');
    expect(formatReplacementDriverLabel({ first_name: 'Awa' })).toBe('Awa');
    expect(formatReplacementDriverLabel({})).toBe('Nouveau chauffeur');
  });
});
