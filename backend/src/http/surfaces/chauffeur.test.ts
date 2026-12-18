import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { verifyTokenSync } from '../../utils/jwt';
import { chauffeurSurface } from './chauffeur';
import { buildTestApp } from '../../testHelpers/supertestApp';

vi.mock('../../utils/jwt', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../utils/jwt')>();
  return {
    ...actual,
    verifyTokenSync: vi.fn(),
  };
});

vi.mock('../../config/db', async () => {
  const helper = await import('../../testHelpers/supertestApp');
  return helper.createDbMock();
});

const app = buildTestApp('/api/chauffeur', chauffeurSurface);

describe("surface chauffeur - garde d'acteur", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('401 sans jeton chauffeur sur une route prot�g�e', async () => {
    const res = await request(app).get('/api/chauffeur/profile');
    expect(res.status).toBe(401);
  });

  it("n'applique pas la garde chauffeur sur /auth/login", async () => {
    // Le routeur auth r�pond (400/401 selon payload) mais ne doit pas �tre bloqu� par requireActor chauffeur.
    const res = await request(app).post('/api/chauffeur/auth/login').send({});
    expect(res.status).not.toBe(403);
    expect([400, 401, 500]).toContain(res.status);
  });

  it('rejette un jeton invalide sur route prot�g�e', async () => {
    vi.mocked(verifyTokenSync).mockImplementation(() => { throw new Error('bad'); });
    const res = await request(app).get('/api/chauffeur/profile').set('Authorization', 'Bearer bad');
    expect(res.status).toBe(401);
  });
});
