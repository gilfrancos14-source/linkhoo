import { beforeEach, describe, expect, it, vi } from 'vitest';

const { queryMock } = vi.hoisted(() => ({ queryMock: vi.fn() }));
vi.mock('../db/pool', () => ({ pool: { query: queryMock } }));

const { findMock } = vi.hoisted(() => ({ findMock: vi.fn() }));
vi.mock('./driverReplacement', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./driverReplacement')>();
  return {
    ...actual,
    findReplacementDriver: findMock,
  };
});

const { sendNotificationMock } = vi.hoisted(() => ({ sendNotificationMock: vi.fn() }));
vi.mock('./notifications', () => ({ sendNotification: sendNotificationMock }));

const {
  notifyClientTaxiNoDriverMock,
  notifyClientTaxiReassignedMock,
} = vi.hoisted(() => ({
  notifyClientTaxiNoDriverMock: vi.fn(),
  notifyClientTaxiReassignedMock: vi.fn(),
}));
vi.mock('./clientNotifications', () => ({
  notifyClientTaxiNoDriver: notifyClientTaxiNoDriverMock,
  notifyClientTaxiReassigned: notifyClientTaxiReassignedMock,
}));

import { attemptTaxiReassignment } from './taxiReassignment';

const mission = {
  id: 'mission-1',
  client_id: 'client-1',
  market: 'CI',
  pickup_address: 'Plateau',
  destination_address: 'Cocody',
  price: 2000,
  pickup_lat: 5.32,
  pickup_lng: -4.02,
  dispatch_attempts: 0,
};

const replacement = {
  vehicle_id: 'vehicle-2',
  driver_id: 'driver-2',
  device_token: 'tok-driver-2',
  first_name: 'Awa',
  last_name: 'Traoré',
  brand: 'Toyota',
  model: 'Corolla',
  license_plate: 'AB-123-CD',
  last_location: { lat: 5.31, lng: -4.01 },
};

const label = 'Awa Traoré — Toyota Corolla (AB-123-CD)';

describe('attemptTaxiReassignment', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sendNotificationMock.mockResolvedValue(undefined);
    notifyClientTaxiReassignedMock.mockResolvedValue(true);
    notifyClientTaxiNoDriverMock.mockResolvedValue(true);
  });

  it('assigne le remplaçant, notifie le chauffeur et le client (push + durable)', async () => {
    findMock.mockResolvedValue(replacement);
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes('UPDATE missions')) return { rows: [], rowCount: 1 };
      if (sql.includes('FROM clients')) {
        return { rows: [{ email: 'client@example.com', device_token: 'tok-client' }] };
      }
      return { rows: [], rowCount: 1 };
    });

    const outcome = await attemptTaxiReassignment({
      mission,
      excludeDriverId: 'driver-1',
      via: 'decline',
    });

    expect(outcome).toMatchObject({ reassigned: true, driverLabel: label });
    expect(queryMock).toHaveBeenCalledWith(
      expect.stringContaining('SET driver_id = $2, vehicle_id = $3'),
      ['mission-1', 'driver-2', 'vehicle-2'],
    );
    const assignmentSql = String(queryMock.mock.calls[0][0]);
    expect(assignmentSql).toContain('EXISTS (');
    expect(assignmentSql).toContain('drivers d');
    expect(assignmentSql).toContain('NOT EXISTS (');
    expect(assignmentSql).toContain('missions m');
    expect(queryMock).toHaveBeenCalledWith(
      expect.stringContaining("'reassigned'"),
      [
        'mission-1',
        'driver-2',
        JSON.stringify({ fromDriverId: 'driver-1', via: 'decline' }),
      ],
    );
    expect(sendNotificationMock).toHaveBeenCalledWith(
      'tok-driver-2',
      'Nouvelle demande de course',
      expect.stringContaining('Plateau à Cocody'),
      { type: 'mission_request', missionId: 'mission-1' },
    );
    expect(sendNotificationMock).toHaveBeenCalledWith(
      'tok-client',
      'Nouveau chauffeur assigné',
      `Votre chauffeur a décliné. Nouveau chauffeur : ${label}.`,
      { type: 'mission_reassigning', missionId: 'mission-1' },
    );
    expect(notifyClientTaxiReassignedMock).toHaveBeenCalledWith({
      missionId: 'mission-1',
      driverId: 'driver-2',
      clientEmail: 'client@example.com',
      driverLabel: label,
      cancelled: false,
      redispatch: false,
      market: 'CI',
    });
    expect(notifyClientTaxiNoDriverMock).not.toHaveBeenCalled();
  });

  it('en relance planifiée, notifie sans rappeler le départ du chauffeur précédent', async () => {
    findMock.mockResolvedValue(replacement);
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes('UPDATE missions')) return { rows: [], rowCount: 1 };
      if (sql.includes('FROM clients')) {
        return { rows: [{ email: 'client@example.com', device_token: null }] };
      }
      return { rows: [], rowCount: 1 };
    });

    await attemptTaxiReassignment({ mission, excludeDriverId: null, via: 'redispatch_job' });

    expect(findMock).toHaveBeenCalledWith(
      expect.objectContaining({ missionId: 'mission-1', excludeDriverId: null, market: 'CI' }),
    );
    expect(sendNotificationMock).toHaveBeenCalledWith(
      'tok-driver-2',
      'Nouvelle demande de course',
      expect.any(String),
      { type: 'mission_request', missionId: 'mission-1' },
    );
    expect(notifyClientTaxiReassignedMock).toHaveBeenCalledWith(
      expect.objectContaining({
        redispatch: true,
        market: 'CI',
        driverLabel: label,
      }),
    );
  });

  it('sans remplaçant en refus : notifie la recherche en cours (push + durable)', async () => {
    findMock.mockResolvedValue(null);
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM clients')) {
        return { rows: [{ email: 'client@example.com', device_token: 'tok-client' }] };
      }
      return { rows: [], rowCount: 0 };
    });

    const outcome = await attemptTaxiReassignment({
      mission,
      excludeDriverId: 'driver-1',
      via: 'decline',
    });

    expect(outcome.reassigned).toBe(false);
    expect(queryMock.mock.calls.some(([sql]) => String(sql).includes('UPDATE missions'))).toBe(false);
    expect(sendNotificationMock).toHaveBeenCalledWith(
      'tok-client',
      'Recherche de chauffeur en cours',
      'Votre chauffeur a décliné. Nous recherchons un autre chauffeur disponible.',
      { type: 'mission_declined_pending', missionId: 'mission-1' },
    );
    expect(notifyClientTaxiNoDriverMock).toHaveBeenCalledWith({
      missionId: 'mission-1',
      fromDriverId: 'driver-1',
      clientEmail: 'client@example.com',
      cancelled: false,
      market: 'CI',
    });
  });

  it('refuse l’assignation si le remplaçant est devenu indisponible entre la sélection et l’UPDATE', async () => {
    findMock.mockResolvedValue(replacement);
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes('UPDATE missions')) return { rows: [], rowCount: 0 };
      if (sql.includes('FROM clients')) {
        return { rows: [{ email: 'client@example.com', device_token: 'tok-client' }] };
      }
      return { rows: [], rowCount: 0 };
    });

    const outcome = await attemptTaxiReassignment({
      mission,
      excludeDriverId: 'driver-1',
      via: 'decline',
    });

    expect(outcome).toMatchObject({ reassigned: false, driver: null, driverLabel: null });
    expect(sendNotificationMock).not.toHaveBeenCalledWith(
      'tok-driver-2',
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );
    expect(notifyClientTaxiReassignedMock).not.toHaveBeenCalled();
    expect(notifyClientTaxiNoDriverMock).toHaveBeenCalledWith(
      expect.objectContaining({ missionId: 'mission-1', fromDriverId: 'driver-1' }),
    );
  });

  it('en relance planifiée sans remplaçant : aucun spam client', async () => {
    findMock.mockResolvedValue(null);

    const outcome = await attemptTaxiReassignment({
      mission,
      excludeDriverId: null,
      via: 'redispatch_job',
    });

    expect(outcome.reassigned).toBe(false);
    expect(sendNotificationMock).not.toHaveBeenCalled();
    expect(notifyClientTaxiNoDriverMock).not.toHaveBeenCalled();
    expect(notifyClientTaxiReassignedMock).not.toHaveBeenCalled();
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('ne cherche plus de remplaçant au-delà du plafond de tentatives', async () => {
    const outcome = await attemptTaxiReassignment({
      mission: { ...mission, dispatch_attempts: 5 },
      excludeDriverId: 'driver-1',
      via: 'redispatch_job',
    });

    expect(outcome.reassigned).toBe(false);
    expect(findMock).not.toHaveBeenCalled();
    expect(notifyClientTaxiNoDriverMock).not.toHaveBeenCalled();
  });
});
