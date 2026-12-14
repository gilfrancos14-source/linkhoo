import request from 'supertest';
import { verifyToken } from '@clerk/backend';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import partnersRouter from './partners';
import { requireClerkAuth } from '../middleware/clerkAuth';
import { supabaseAdmin } from '../config/supabase';
import {
  buildTestApp,
  clerkBearer,
  defaultVerifyToken,
  fakeChain,
  useSupabaseTables,
  type FakeChain,
} from '../testHelpers/supertestApp';

vi.mock('../config/supabase', async () => {
  const helper = await import('../testHelpers/supertestApp');
  return helper.createSupabaseMock();
});

vi.mock('@clerk/backend', () => ({
  verifyToken: vi.fn(),
  createClerkClient: vi.fn(),
}));

const app = buildTestApp('/api/partners', partnersRouter, {
  middlewares: [requireClerkAuth],
});

let gerants: FakeChain;
let partners: FakeChain;

function stub(): void {
  useSupabaseTables(supabaseAdmin.from, { gerants, partners });
}

const principal = clerkBearer('principal_1');
const normalGerant = clerkBearer('gerant_1');

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(verifyToken).mockImplementation(defaultVerifyToken);
  gerants = fakeChain({ data: { id: 'g1', is_principal: true, principal_scope: 'market' }, error: null });
  partners = fakeChain({ data: null, error: null });
  stub();
});

describe('/api/partners — accès', () => {
  it('401 sans token Clerk', async () => {
    const res = await request(app).get('/api/partners');
    expect(res.status).toBe(401);
  });

  it('403 pour un gérant qui n’est pas principal', async () => {
    gerants = fakeChain({ data: null, error: null });
    stub();
    const res = await request(app).get('/api/partners').set('Authorization', normalGerant);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('Accès réservé au gérant principal');
  });

  it('200 : le principal voit ses contacts, numéro inclus', async () => {
    const row = {
      id: 'p1',
      manager_id: 'principal_1',
      nom: 'Diallo',
      prenom: 'Amadou',
      phone: '+2250700000000',
      email: null,
      created_at: '2026-01-01T00:00:00Z',
    };
    partners = fakeChain({ data: [row], error: null });
    stub();

    const res = await request(app).get('/api/partners').set('Authorization', principal);
    expect(res.status).toBe(200);
    expect(res.body[0].phone).toBe('+2250700000000');
  });
});

describe('/api/partners — création', () => {
  it('201 : enregistre le contact avec le manager_id du principal', async () => {
    const row = {
      id: 'p1',
      manager_id: 'principal_1',
      nom: 'Diallo',
      prenom: null,
      phone: '+2250700000000',
      email: null,
      created_at: '2026-01-01T00:00:00Z',
    };
    partners = fakeChain({ data: row, error: null });
    stub();

    const res = await request(app)
      .post('/api/partners')
      .set('Authorization', principal)
      .send({ nom: 'Diallo', phone: '+2250700000000' });

    expect(res.status).toBe(201);
    expect(res.body.phone).toBe('+2250700000000');
    expect(partners.insert).toHaveBeenCalledWith(
      expect.objectContaining({ manager_id: 'principal_1', phone: '+2250700000000' }),
    );
  });

  it('400 : refuse un numéro invalide', async () => {
    const res = await request(app)
      .post('/api/partners')
      .set('Authorization', principal)
      .send({ nom: 'Diallo', phone: 'abc' });
    expect(res.status).toBe(400);
  });

  it('403 : un gérant classique ne peut pas créer de contact', async () => {
    gerants = fakeChain({ data: null, error: null });
    stub();
    const res = await request(app)
      .post('/api/partners')
      .set('Authorization', normalGerant)
      .send({ nom: 'Diallo', phone: '+2250700000000' });
    expect(res.status).toBe(403);
  });
});

describe('/api/partners — modification', () => {
  it('404 : ne peut pas modifier le contact d’un autre principal', async () => {
    partners = fakeChain({ data: null, error: null });
    stub();
    const res = await request(app)
      .patch('/api/partners/p1')
      .set('Authorization', principal)
      .send({ nom: 'Autre' });
    expect(res.status).toBe(404);
  });
});
