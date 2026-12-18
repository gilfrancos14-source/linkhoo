import { Router, type RequestHandler } from 'express';
import request from 'supertest';
import { verifyToken } from '@clerk/backend';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getActor, requireActor } from './actor';
import { dbAdmin } from '../config/db';
import { createToken } from '../utils/jwt';
import {
  adminToken,
  buildTestApp,
  clerkBearer,
  defaultVerifyToken,
  fakeChain,
  useDbTables,
} from '../testHelpers/supertestApp';

vi.hoisted(() => {
  process.env.ADMIN_JWT_SECRET = 'secret-de-test';
  process.env.DRIVER_JWT_SECRET = 'driver-secret-test';
});

vi.mock('../config/db', async () => {
  const helper = await import('../testHelpers/supertestApp');
  return helper.createDbMock();
});

vi.mock('@clerk/backend', () => ({
  verifyToken: vi.fn(),
  createClerkClient: vi.fn(),
}));

const router = Router();
const echo: RequestHandler = (req, res) => {
  res.json({ actor: getActor(req) });
};
router.get('/client', requireActor('client'), echo);
router.get('/client-twice', requireActor('client'), requireActor('client'), echo);
router.get('/client-then-gerant', requireActor('client'), requireActor('gerant'), echo);
router.get('/gerant', requireActor('gerant'), echo);
router.get('/admin', requireActor('admin'), echo);
router.get('/chauffeur', requireActor('chauffeur'), echo);

const app = buildTestApp('/api/actor', router);

let clients: ReturnType<typeof fakeChain>;
let gerants: ReturnType<typeof fakeChain>;

function stubTables(): void {
  useDbTables(dbAdmin.from, { clients, gerants });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(verifyToken).mockImplementation(defaultVerifyToken);
  clients = fakeChain({ data: null, error: null });
  gerants = fakeChain({ data: null, error: null });
  stubTables();
});

describe('requireActor — client', () => {
  it("401 sans jeton Clerk et n'interroge pas la base", async () => {
    const res = await request(app).get('/api/actor/client');

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Token d'authentification manquant" });
    expect(dbAdmin.from).not.toHaveBeenCalled();
  });

  it('401 pour un jeton Clerk invalide', async () => {
    vi.mocked(verifyToken).mockRejectedValue(new Error('invalide'));
    const res = await request(app)
      .get('/api/actor/client')
      .set('Authorization', 'Bearer jeton-falsifie');

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Token d'authentification invalide" });
    expect(dbAdmin.from).not.toHaveBeenCalled();
  });

  it('403 si le profil clients n’existe pas', async () => {
    const res = await request(app)
      .get('/api/actor/client')
      .set('Authorization', clerkBearer('user_1'));

    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      error: 'Accès réservé aux comptes client',
      role: 'client',
    });
  });

  it('200 et pose req.actor depuis la ligne clients', async () => {
    clients = fakeChain({ data: { id: 'client-row-1' }, error: null });
    stubTables();

    const res = await request(app)
      .get('/api/actor/client')
      .set('Authorization', clerkBearer('user_1'));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      actor: { type: 'client', id: 'client-row-1', clerkUserId: 'user_1' },
    });
    expect(clients.eq).toHaveBeenCalledWith('clerk_user_id', 'user_1');
  });

  it('500 quand la base �choue', async () => {
    clients = fakeChain({ data: null, error: { message: 'timeout' } });
    stubTables();

    const res = await request(app)
      .get('/api/actor/client')
      .set('Authorization', clerkBearer('user_1'));

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Erreur interne du serveur' });
  });

  it('un second requireActor du même type ne relance ni Clerk ni la base', async () => {
    clients = fakeChain({ data: { id: 'client-row-1' }, error: null });
    stubTables();

    const res = await request(app)
      .get('/api/actor/client-twice')
      .set('Authorization', clerkBearer('user_1'));

    expect(res.status).toBe(200);
    expect(verifyToken).toHaveBeenCalledTimes(1);
    expect(dbAdmin.from).toHaveBeenCalledTimes(1);
  });

  it('403 si la requête a déjà été résolue comme un autre acteur', async () => {
    clients = fakeChain({ data: { id: 'client-row-1' }, error: null });
    stubTables();

    const res = await request(app)
      .get('/api/actor/client-then-gerant')
      .set('Authorization', clerkBearer('user_1'));

    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      error: 'Accès réservé aux comptes gérant',
      role: 'gerant',
      actor: 'client',
    });
    expect(dbAdmin.from).toHaveBeenCalledTimes(1);
  });
});

describe('requireActor — gérant', () => {
  it('403 si seul un profil client existe', async () => {
    clients = fakeChain({ data: { id: 'client-row-1' }, error: null });
    stubTables();

    const res = await request(app)
      .get('/api/actor/gerant')
      .set('Authorization', clerkBearer('user_1'));

    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      error: 'Accès réservé aux comptes gérant',
      role: 'gerant',
    });
    expect(dbAdmin.from).toHaveBeenCalledWith('gerants');
  });

  it('200 et pose req.actor depuis la ligne gerants', async () => {
    gerants = fakeChain({ data: { id: 'gerant-row-1' }, error: null });
    stubTables();

    const res = await request(app)
      .get('/api/actor/gerant')
      .set('Authorization', clerkBearer('user_2'));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      actor: { type: 'gerant', id: 'gerant-row-1', clerkUserId: 'user_2' },
    });
  });
});

describe('requireActor — admin', () => {
  it('401 sans jeton admin', async () => {
    const res = await request(app).get('/api/actor/admin');

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Token d'authentification manquant" });
  });

  it('401 avec un jeton Clerk (pas un JWT admin)', async () => {
    const res = await request(app)
      .get('/api/actor/admin')
      .set('Authorization', clerkBearer('user_1'));

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'Token invalide ou expiré' });
  });

  it('200 et pose req.actor depuis le JWT admin', async () => {
    const res = await request(app)
      .get('/api/actor/admin')
      .set('Authorization', `Bearer ${adminToken({ adminId: 'admin-9', email: 'ops@test.ci' })}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      actor: { type: 'admin', id: 'admin-9', email: 'ops@test.ci' },
    });
    expect(dbAdmin.from).not.toHaveBeenCalled();
  });
});

describe('requireActor — chauffeur', () => {
  it('401 sans jeton chauffeur, même avec driverId en query', async () => {
    const res = await request(app).get('/api/actor/chauffeur?driverId=driver-victime');

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'Driver authentication required' });
  });

  it('401 avec un jeton Clerk (pas un JWT chauffeur)', async () => {
    const res = await request(app)
      .get('/api/actor/chauffeur')
      .set('Authorization', clerkBearer('user_1'));

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'Invalid or expired driver token' });
  });

  it('403 avec un jeton d’inscription chauffeur (rôle non actif)', async () => {
    const token = createToken({ id: 'driver-1', role: 'driver_registration' });
    const res = await request(app)
      .get('/api/actor/chauffeur')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'Invalid driver identity' });
  });

  it('200 et pose req.actor depuis le JWT chauffeur', async () => {
    const token = createToken({ id: 'driver-1', role: 'driver' });
    const res = await request(app)
      .get('/api/actor/chauffeur')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      actor: { type: 'chauffeur', id: 'driver-1' },
    });
    expect(dbAdmin.from).not.toHaveBeenCalled();
  });
});
