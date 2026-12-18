import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { publicSurface } from './public';
import { dbAdmin, dbPublic } from '../../config/db';
import {
  buildTestApp,
  fakeChain,
  useDbTables,
} from '../../testHelpers/supertestApp';

vi.mock('../../config/db', async () => {
  const helper = await import('../../testHelpers/supertestApp');
  return helper.createDbMock();
});

const app = buildTestApp('/api/public', publicSurface);

const checkQuery =
  '/api/public/reservations/check?room_id=room-1&date_debut=2027-01-10&date_fin=2027-01-12';

beforeEach(() => {
  vi.clearAllMocks();
  useDbTables(dbPublic.from, {
    categories: fakeChain({ data: [{ id: 'c1', title: 'Meublé' }], error: null }),
  });
  useDbTables(dbAdmin.from, {});
  vi.mocked(dbAdmin.rpc).mockResolvedValue({ data: false, error: null } as never);
});

describe('surface publique /api/public', () => {
  it('sert les lectures sans authentification', async () => {
    const categories = await request(app).get('/api/public/categories?market=CI');
    expect(categories.status).toBe(200);
    expect(categories.body).toEqual([{ id: 'c1', title: 'Meublé' }]);

    const rooms = await request(app).get('/api/public/rooms');
    expect(rooms.status).toBe(200);
    expect(rooms.body).toEqual([]);

    const featured = await request(app).get('/api/public/reviews/featured');
    expect(featured.status).toBe(200);
    expect(featured.body).toEqual([]);

    const tourism = await request(app).get('/api/public/tourism?market=CI');
    expect(tourism.status).toBe(200);
    expect(tourism.body).toEqual({ big: [], small: [] });
  });

  it('expose le calcul de disponibilité /reservations/check', async () => {
    const res = await request(app).get(checkQuery);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ hasConflict: false });
    expect(dbAdmin.rpc).toHaveBeenCalledWith('has_date_conflict', {
      p_room_id: 'room-1',
      p_date_debut: '2027-01-10',
      p_date_fin: '2027-01-12',
      p_exclude_id: null,
    });
  });

  it('n’expose aucune écriture ni route réservée à un autre acteur', async () => {
    const postCategory = await request(app)
      .post('/api/public/categories')
      .send({ title: 'Nouvelle', market: 'CI' });
    expect(postCategory.status).toBe(404);

    const postRoom = await request(app).post('/api/public/rooms').send({});
    expect(postRoom.status).toBe(404);

    const postReview = await request(app)
      .post('/api/public/reviews')
      .send({ reservation_id: 'r1' });
    expect(postReview.status).toBe(404);

    const reviewsMine = await request(app).get('/api/public/reviews/mine');
    expect(reviewsMine.status).toBe(404);

    // `/rooms/mine` n'existe pas sur la surface publique : le wildcard `/:id`
    // ne doit jamais renvoyer de chambre (id inconnu → 404).
    const roomsMine = await request(app).get('/api/public/rooms/mine');
    expect(roomsMine.status).toBe(404);
  });
});
