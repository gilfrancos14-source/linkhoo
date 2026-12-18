import request from 'supertest';
import { verifyToken } from '@clerk/backend';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { gerantSurface } from './gerant';
import { dbAdmin, dbPublic } from '../../config/db';
import {
  buildTestApp,
  clerkBearer,
  defaultVerifyToken,
  fakeChain,
  useDbTables,
} from '../../testHelpers/supertestApp';

vi.mock('../../config/db', async () => {
  const helper = await import('../../testHelpers/supertestApp');
  return helper.createDbMock();
});

vi.mock('@clerk/backend', () => ({
  verifyToken: vi.fn(),
  createClerkClient: vi.fn(),
}));

const app = buildTestApp('/api/gerant', gerantSurface);
const AUTH = clerkBearer('user_gerant');

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(verifyToken).mockImplementation(defaultVerifyToken);
  vi.mocked(dbAdmin.rpc).mockResolvedValue({ data: [], error: null } as never);
  vi.mocked(dbPublic.from).mockImplementation(
    () => fakeChain({ data: null, error: null }) as never,
  );
  useDbTables(dbAdmin.from, {});
});

describe('surface g�rant � garde d�acteur', () => {
  it('401 sans jeton Clerk', async () => {
    const res = await request(app).get('/api/gerant/profile');
    expect(res.status).toBe(401);
  });

  it('403 pour un jeton Clerk sans profil g�rant', async () => {
    useDbTables(dbAdmin.from, {
      gerants: fakeChain({ data: null, error: null }),
    });
    const res = await request(app).get('/api/gerant/profile').set('Authorization', AUTH);
    expect(res.status).toBe(403);
    expect(res.body.role).toBe('gerant');
    expect(res.body.error).toContain('g');
  });

  it('sert le profil du g�rant authentifi�', async () => {
    useDbTables(dbAdmin.from, {
      gerants: [
        fakeChain({ data: { id: 'gerant-1' }, error: null }),
        fakeChain({ data: { id: 'gerant-1', clerk_user_id: 'user_gerant', nom: 'Yao' }, error: null }),
      ],
    });
    const res = await request(app).get('/api/gerant/profile').set('Authorization', AUTH);
    expect(res.status).toBe(200);
    expect(res.body.nom).toBe('Yao');
  });

  it('liste les chambres du g�rant (route /rooms/mine)', async () => {
    useDbTables(dbAdmin.from, {
      gerants: fakeChain({ data: { id: 'gerant-1' }, error: null }),
      rooms: fakeChain({ data: [{ id: 'room-1', title: 'Studio' }], error: null }),
    });
    const res = await request(app).get('/api/gerant/rooms/mine').set('Authorization', AUTH);
    expect(res.status).toBe(200);
    expect(res.body).toEqual([{ id: 'room-1', title: 'Studio' }]);
  });

  it('liste les reservations du gerant authentifie (flux gerant)', async () => {
    useDbTables(dbAdmin.from, {
      gerants: [
        fakeChain({ data: { id: 'gerant-1' }, error: null }),
        fakeChain({ data: { id: 'gerant-1' }, error: null }),
      ],
      rooms: fakeChain({ data: [{ id: 'room-1' }], error: null }),
      reservations: fakeChain({
        data: [{ id: 'res-1', room_id: 'room-1', client_phone: '90000000', statut: 'en_attente' }],
        error: null,
      }),
    });
    const res = await request(app).get('/api/gerant/reservations').set('Authorization', AUTH);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body[0].id).toBe('res-1');
    expect(res.body[0].client_phone).toBeUndefined();
  });

  it("refuse la modification d'une reservation appartenant a un autre gerant (isolation)", async () => {
    useDbTables(dbAdmin.from, {
      gerants: [
        fakeChain({ data: { id: 'gerant-1' }, error: null }),
        fakeChain({ data: { id: 'gerant-1' }, error: null }),
      ],
      reservations: fakeChain({
        data: { id: 'res-other', room_id: 'room-other', client_phone: '90000000', statut: 'en_attente', payment_status: 'unpaid', client_email: null, room_title: 'X' },
        error: null,
      }),
      rooms: fakeChain({
        data: { gerant_id: 'gerant-other', title: 'Autre', price: 1000, currency: 'XOF', city: 'Lome' },
        error: null,
      }),
    });
    const res = await request(app)
      .patch('/api/gerant/reservations/res-other')
      .set('Authorization', AUTH)
      .send({ statut: 'confirmee' });
    expect(res.status).toBe(403);
  });
});
