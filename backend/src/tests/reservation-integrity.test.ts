import request from 'supertest';
import { verifyToken } from '@clerk/backend';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import reservationsRouter from '../routes/reservations';
import { dbAdmin } from '../config/db';
import { publishNotificationChanged } from '../utils/realtime';
import { notifyClientReservationDecision } from '../services/clientNotifications';
import { RESERVATION_DATE_IN_PAST_MESSAGE } from '../validations/reservation';
import {
  buildTestApp,
  clerkBearer,
  defaultVerifyToken,
  fakeChain,
  useDbTables,
  type FakeChain,
} from '../testHelpers/supertestApp';

vi.mock('../config/db', async () => {
  const helper = await import('../testHelpers/supertestApp');
  return helper.createDbMock();
});

vi.mock('@clerk/backend', () => ({
  verifyToken: vi.fn(),
  createClerkClient: vi.fn(),
}));

vi.mock('../utils/rateLimiters', () => ({
  createClientLimiter: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}));

vi.mock('../utils/realtime', () => ({
  publishNotificationChanged: vi.fn(async () => {}),
}));

vi.mock('../services/clientNotifications', () => ({
  notifyClientReservationDecision: vi.fn(async () => true),
}));

const app = buildTestApp('/api/reservations', reservationsRouter);

const validReservation = {
  client_name: 'Jean Koffi',
  client_email: 'jean@example.ci',
  client_phone: '+225 07 00 00 00 00',
  room_id: 'room-1',
  room_title: 'Studio Cocody',
  date_debut: '2030-05-01',
  date_fin: '2030-05-04',
  duree_nombre: 3,
  duree_unite: 'nuit',
  montant: 150000,
};

const availableRoom = {
  id: 'room-1',
  disponible: true,
  title: 'Studio Cocody',
  price_num: 5000,
  price_unit: '/ nuit',
  gerant_id: 'user_1',
};

const qualifiedGerant = {
  is_verified: true,
  is_premium: true,
  premium_expires_at: '2099-01-01T00:00:00.000Z',
};

let gerants: FakeChain;
let rooms: FakeChain;
let reservations: FakeChain;
let clients: FakeChain;
let notifications: FakeChain;

function stubTables(tables: Record<string, FakeChain | FakeChain[]> = {}): void {
  useDbTables(dbAdmin.from, {
    gerants,
    rooms,
    reservations,
    clients,
    notifications,
    client_notifications: fakeChain({ data: null, error: null }),
    ...tables,
  });
}

function mockRpc(
  results: unknown[] | ((args: Record<string, unknown>) => unknown),
): void {
  const queue = Array.isArray(results) ? [...results] : null;
  const impl = Array.isArray(results) ? null : results;
  const rpcMock = vi.mocked(dbAdmin.rpc) as unknown as {
    mockImplementation(impl: (_name: string, args: Record<string, unknown>) => Promise<unknown>): unknown;
  };
  rpcMock.mockImplementation(async (_name, args) =>
    (queue ? queue.shift() : impl?.(args)) as never,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(verifyToken).mockImplementation(defaultVerifyToken);
  gerants = fakeChain({ data: null, error: null });
  rooms = fakeChain({ data: null, error: null });
  reservations = fakeChain({ data: null, error: null });
  clients = fakeChain({ data: null, error: null });
  notifications = fakeChain({ data: null, error: null });
  stubTables();
});

describe('P0.4 — garde des dates passées (création & disponibilité)', () => {
  it('POST /api/reservations refuse une date de début passée', async () => {
    const res = await request(app)
      .post('/api/reservations')
      .set('Authorization', clerkBearer('user_1'))
      .send({ ...validReservation, date_debut: '2020-05-01', date_fin: '2020-05-04' });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: RESERVATION_DATE_IN_PAST_MESSAGE,
      code: 'DATE_IN_PAST',
    });
    expect(dbAdmin.rpc).not.toHaveBeenCalled();
  });

  it('POST /api/reservations mappe la garde SQL DATE_IN_PAST en 409', async () => {
    clients = fakeChain({ data: { email: 'jean@example.ci' }, error: null });
    rooms = fakeChain({ data: availableRoom, error: null });
    stubTables({ clients, rooms });
    mockRpc([{ data: null, error: { message: 'DATE_IN_PAST' } }]);

    const res = await request(app)
      .post('/api/reservations')
      .set('Authorization', clerkBearer('user_1'))
      .send(validReservation);

    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      error: RESERVATION_DATE_IN_PAST_MESSAGE,
      code: 'DATE_IN_PAST',
    });
    expect(dbAdmin.rpc).toHaveBeenCalledWith(
      'create_reservation_checked',
      expect.objectContaining({ p_date_debut: '2030-05-01' }),
    );
  });

  it('GET /api/reservations/check refuse une date de début passée', async () => {
    const res = await request(app).get(
      '/api/reservations/check?room_id=room-1&date_debut=2020-05-01&date_fin=2020-05-04',
    );

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: RESERVATION_DATE_IN_PAST_MESSAGE,
      code: 'DATE_IN_PAST',
    });
    expect(dbAdmin.rpc).not.toHaveBeenCalled();
  });
});

describe('P0.4 — confirmation conditionnelle et idempotente', () => {
  beforeEach(() => {
    gerants = fakeChain({ data: qualifiedGerant, error: null });
    rooms = fakeChain({ data: { gerant_id: 'user_1' }, error: null });
    reservations = fakeChain({
      data: {
        id: 'r1',
        room_id: 'room-1',
        room_title: 'Studio Cocody',
        client_email: 'jean@example.ci',
        date_debut: '2030-05-01',
        date_fin: '2030-05-04',
        statut: 'en_attente',
        payment_status: 'unpaid',
      },
      error: null,
    });
    stubTables();
  });

  it('409 RESERVATION_NOT_PENDING si le statut SQL n’est plus en_attente', async () => {
    mockRpc([{ data: null, error: { message: 'RESERVATION_NOT_PENDING' } }]);

    const res = await request(app)
      .patch('/api/reservations/r1')
      .set('Authorization', clerkBearer('user_1'))
      .send({ statut: 'confirmee' });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('RESERVATION_NOT_PENDING');
    expect(notifyClientReservationDecision).not.toHaveBeenCalled();
  });

  it('409 DATE_IN_PAST si la confirmation arrive après la date d’arrivée', async () => {
    mockRpc([{ data: null, error: { message: 'DATE_IN_PAST' } }]);

    const res = await request(app)
      .patch('/api/reservations/r1')
      .set('Authorization', clerkBearer('user_1'))
      .send({ statut: 'confirmee' });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('DATE_IN_PAST');
    expect(notifyClientReservationDecision).not.toHaveBeenCalled();
  });

  it('200 idempotent si la réservation est déjà confirmée : ni RPC ni notification', async () => {
    const current = fakeChain({
      data: {
        id: 'r1',
        room_id: 'room-1',
        room_title: 'Studio Cocody',
        client_email: 'jean@example.ci',
        date_debut: '2030-05-01',
        date_fin: '2030-05-04',
        statut: 'confirmee',
        payment_status: 'paid',
      },
      error: null,
    });
    const existing = fakeChain({
      data: {
        id: 'r1',
        room_id: 'room-1',
        room_title: 'Studio Cocody',
        client_email: 'jean@example.ci',
        client_phone: '+2250700000000',
        statut: 'confirmee',
      },
      error: null,
    });
    reservations = current;
    stubTables({ reservations: [current, existing] });

    const res = await request(app)
      .patch('/api/reservations/r1')
      .set('Authorization', clerkBearer('user_1'))
      .send({ statut: 'confirmee' });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: 'r1', statut: 'confirmee' });
    expect(res.body).not.toHaveProperty('client_phone');
    expect(dbAdmin.rpc).not.toHaveBeenCalled();
    expect(notifyClientReservationDecision).not.toHaveBeenCalled();
    expect(publishNotificationChanged).not.toHaveBeenCalled();
  });
});
