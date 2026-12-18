import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import categoriesRouter from './categories';
import { dbAdmin, dbPublic } from '../config/db';
import {
  adminToken,
  buildTestApp,
  fakeChain,
  type FakeChain,
} from '../testHelpers/supertestApp';

vi.hoisted(() => {
  process.env.ADMIN_JWT_SECRET = 'secret-de-test';
});

vi.mock('../config/db', async () => {
  const helper = await import('../testHelpers/supertestApp');
  return helper.createDbMock();
});

const app = buildTestApp('/api/categories', categoriesRouter);

const validCategory = {
  title: 'Meublé',
  img: 'https://cdn.example.com/meuble.webp',
  alt: 'Meublé à Abidjan',
  market: 'CI',
};

const bearer = () => `Bearer ${adminToken()}`;

let publicChain: FakeChain;
let adminChain: FakeChain;

function superadminChain(): FakeChain {
  return fakeChain({
    data: { id: 'admin-1', email: 'admin@test.ci', is_superadmin: true, permissions: [] },
    error: null,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  publicChain = fakeChain({ data: [], error: null });
  adminChain = fakeChain({ data: null, error: null });
  vi.mocked(dbPublic.from).mockReturnValue(publicChain as never);
  vi.mocked(dbAdmin.from).mockImplementation((table: string) => {
    if (table === 'admins') return superadminChain() as never;
    if (table === 'categories') return adminChain as never;
    return fakeChain({ data: null, error: null }) as never;
  });
});

describe('GET /api/categories', () => {
  it('200 : renvoie la liste filtrée par marché', async () => {
    publicChain = fakeChain({ data: [{ id: 'c1', title: 'Meublé' }], error: null });
    vi.mocked(dbPublic.from).mockReturnValue(publicChain as never);

    const res = await request(app).get('/api/categories?market=CI');

    expect(res.status).toBe(200);
    expect(res.body).toEqual([{ id: 'c1', title: 'Meublé' }]);
    expect(publicChain.eq).toHaveBeenCalledWith('market', 'CI');
  });

  it('200 : renvoie toutes les catégories sans paramètre', async () => {
    publicChain = fakeChain({ data: [{ id: 'c1' }, { id: 'c2' }], error: null });
    vi.mocked(dbPublic.from).mockReturnValue(publicChain as never);

    const res = await request(app).get('/api/categories');

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(2);
    expect(publicChain.eq).not.toHaveBeenCalled();
  });

  it('400 sur un marché inconnu', async () => {
    const res = await request(app).get('/api/categories?market=XX');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Paramètres invalides' });
  });
});

describe('POST /api/categories', () => {
  it('400 si le titre manque', async () => {
    const res = await request(app).post('/api/categories').set('Authorization', bearer()).send({ ...validCategory, title: '' });
    expect(res.status).toBe(400);
  });

  it('401 sans auth admin', async () => {
    const res = await request(app).post('/api/categories').send(validCategory);
    expect(res.status).toBe(401);
  });

  it('201 : insère la catégorie', async () => {
    adminChain = fakeChain({ data: { id: 'uuid-1', ...validCategory }, error: null });
    vi.mocked(dbAdmin.from).mockImplementation((table: string) => {
      if (table === 'admins') return superadminChain() as never;
      if (table === 'categories') return adminChain as never;
      return fakeChain({ data: null, error: null }) as never;
    });

    const res = await request(app).post('/api/categories').set('Authorization', bearer()).send(validCategory);

    expect(res.status).toBe(201);
    expect(adminChain.insert).toHaveBeenCalledWith(expect.objectContaining({ title: 'Meublé', market: 'CI' }));
  });
});

describe('PUT /api/categories/:id', () => {
  it('400 sur un identifiant vide', async () => {
    const res = await request(app).put('/api/categories/%20').set('Authorization', bearer()).send({ title: 'x' });
    expect(res.status).toBe(400);
  });

  it('404 quand la catégorie n’existe pas', async () => {
    adminChain = fakeChain({ data: null, error: null });
    vi.mocked(dbAdmin.from).mockImplementation((table: string) => {
      if (table === 'admins') return superadminChain() as never;
      if (table === 'categories') return adminChain as never;
      return fakeChain({ data: null, error: null }) as never;
    });

    const res = await request(app).put('/api/categories/cat-1').set('Authorization', bearer()).send({ title: 'Nouveau' });
    expect(res.status).toBe(404);
  });

  it('200 : met à jour la catégorie', async () => {
    adminChain = fakeChain({ data: { id: 'cat-1', title: 'Nouveau' }, error: null });
    vi.mocked(dbAdmin.from).mockImplementation((table: string) => {
      if (table === 'admins') return superadminChain() as never;
      if (table === 'categories') return adminChain as never;
      return fakeChain({ data: null, error: null }) as never;
    });

    const res = await request(app).put('/api/categories/cat-1').set('Authorization', bearer()).send({ title: 'Nouveau' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: 'cat-1', title: 'Nouveau' });
  });
});

describe('DELETE /api/categories/:id', () => {
  it('401 sans auth admin', async () => {
    const res = await request(app).delete('/api/categories/cat-1');
    expect(res.status).toBe(401);
  });

  it('404 quand la catégorie n’existe pas', async () => {
    adminChain = fakeChain({ data: null, error: null });
    vi.mocked(dbAdmin.from).mockImplementation((table: string) => {
      if (table === 'admins') return superadminChain() as never;
      if (table === 'categories') return adminChain as never;
      return fakeChain({ data: null, error: null }) as never;
    });

    const res = await request(app).delete('/api/categories/cat-1').set('Authorization', bearer());
    expect(res.status).toBe(404);
  });

  it('204 : supprime la catégorie', async () => {
    adminChain = fakeChain({ data: { id: 'cat-1' }, error: null });
    vi.mocked(dbAdmin.from).mockImplementation((table: string) => {
      if (table === 'admins') return superadminChain() as never;
      if (table === 'categories') return adminChain as never;
      return fakeChain({ data: null, error: null }) as never;
    });

    const res = await request(app).delete('/api/categories/cat-1').set('Authorization', bearer());
    expect(res.status).toBe(204);
  });
});
