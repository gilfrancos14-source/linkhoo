import { Server as NetServer } from 'node:net';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { fakeChain } from './testHelpers/supertestApp';
import { collectRoutes, readRouteSnapshot, writeRouteSnapshot } from './testHelpers/routeInventory';
import { LEGACY_SUNSET_HTTP_DATE } from './http/legacy';
vi.mock('ws', () => {
  class FakeWebSocketServer {
    on = vi.fn();
    close = vi.fn();
  }
  const FakeWebSocket = { CONNECTING: 0, OPEN: 1 };
  return {
    WebSocketServer: FakeWebSocketServer,
    Server: FakeWebSocketServer,
    WebSocket: FakeWebSocket,
    default: { WebSocketServer: FakeWebSocketServer, WebSocket: FakeWebSocket },
  };
});



interface DbMockState {
  dbPublic: { from: Mock };
  dbAdmin: { from: Mock; rpc: Mock };
}

/**
 * `src/index.ts` lit les variables d'environnement au chargement (et appelle
 * process.exit(1) en cas de manque) : elles sont figées AVANT l'import du
 * module. NODE_ENV n'est jamais `production` ici, ce qui garde l'origine CORS
 * par défaut (localhost:5173) active.
 */
const envGuard = vi.hoisted(() => {
  const keys = [
    'NODE_ENV',
    'TRUST_PROXY',
    'ALLOWED_ORIGINS',
    'APP_PUBLIC_URL',
    'CLERK_SECRET_KEY',
    'ADMIN_JWT_SECRET',
    'PAWAPAY_API_KEY',
    'PAWAPAY_MERCHANT_ID',
    'PAWAPAY_ENV',
    'PORT',
    'STORAGE_PUBLIC_BASE_URL',
    'IMAGE_CHECK_MODE',
  ] as const;
  const savedEnv: Record<string, string | undefined> = {};
  for (const key of keys) {
    savedEnv[key] = process.env[key];
  }

  process.env.NODE_ENV = 'test';
  process.env.CLERK_SECRET_KEY ??= 'sk_clerk_index_test';
  process.env.ADMIN_JWT_SECRET ??= 'secret-admin-index-test';
  process.env.PAWAPAY_API_KEY ??= 'pawapay_api_key_index_test';
  process.env.PAWAPAY_MERCHANT_ID ??= 'pawapay_merchant_index_test';
  process.env.PAWAPAY_ENV ??= 'sandbox';
  delete process.env.TRUST_PROXY;
  delete process.env.ALLOWED_ORIGINS;
  delete process.env.APP_PUBLIC_URL;

  return { keys, savedEnv };
});

const dbState = vi.hoisted(() => ({ mocks: null as DbMockState | null }));

vi.mock('./config/db', async () => {
  const helper = await import('./testHelpers/supertestApp');
  const mocks = helper.createDbMock();
  dbState.mocks = mocks as unknown as DbMockState;
  return mocks;
});

/**
 * `src/index.ts` appelle `app.listen(port)` à l'import. Le prototype est donc
 * neutralisé pendant la seule durée de l'import (supertest a besoin du vrai
 * `listen` juste après) : aucun socket n'est ouvert.
 */
async function importIndex(): Promise<typeof import('./index')> {
  const proto = NetServer.prototype as unknown as Record<string, unknown>;
  const originalListen = proto.listen;
  proto.listen = function listen(this: NetServer) {
    return this;
  };
  try {
    return await import('./index');
  } finally {
    proto.listen = originalListen;
  }
}

function emptyChain() {
  return fakeChain({ data: [], error: null });
}

function resetDbMocks(): void {
  const mocks = dbState.mocks;
  if (!mocks) throw new Error('Le mock de config/db n’a pas été enregistré');
  mocks.dbPublic.from.mockImplementation(emptyChain);
  mocks.dbAdmin.from.mockImplementation(emptyChain);
  mocks.dbAdmin.rpc.mockResolvedValue({ data: [], error: null });
}

// Hooks de niveau fichier : le second montage (production) s'exécute dans un
// describe frère, donc la restauration de l'environnement doit attendre la fin
// du fichier — sinon les variables requises par src/index.ts auraient disparu
// avant le second import.
let app: Express;

beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const indexModule = await importIndex();
  app = indexModule.default;
  resetDbMocks();
  // Ce hook importe toute l'application Express : sous charge (suite complète,
  // workers parallèles) l'import dépasse facilement 20 s. Le test reste isolé
  // et rapide ; on laisse une marge confortable sans masquer un vrai blocage.
  // 120 s : sous une suite complète à 8 workers, l'import a déjà dépassé 60 s.
}, 120000);

afterAll(() => {
  vi.restoreAllMocks();
  for (const key of envGuard.keys) {
    const value = envGuard.savedEnv[key];
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
});

describe('montage de src/index.ts', () => {
  it('sert /api/health avec un horodatage ISO', async () => {
    const res = await request(app).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(Number.isNaN(Date.parse(res.body.timestamp))).toBe(false);
  });

  it('conserve l’inventaire des routes (retrait sans alias interdit)', () => {
    const routes = collectRoutes(app);
    if (process.env.UPDATE_ROUTE_SNAPSHOT === '1') writeRouteSnapshot(routes);
    expect(routes).toEqual(readRouteSnapshot());
  });

  it('monte les surfaces par acteur (client/chauffeur gardés, public ouvert)', async () => {
    const client = await request(app).get('/api/client/inexistant');
    expect(client.status).toBe(401);

    const gerant = await request(app).get('/api/gerant/inexistant');
    expect(gerant.status).toBe(401);

    const chauffeur = await request(app).get('/api/chauffeur/inexistant');
    expect(chauffeur.status).toBe(401);

    const publicRoute = await request(app).get('/api/public/inexistant');
    expect(publicRoute.status).toBe(404);
    expect(publicRoute.body).toEqual({ error: 'Route introuvable' });
  });

  it('applique les en-têtes de sécurité helmet et masque x-powered-by', async () => {
    const res = await request(app).get('/api/health');

    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('met en cache publiquement les endpoints publics de la home', async () => {
    const res = await request(app).get('/api/public/banners');

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=0, stale-while-revalidate=300');
  });

  it('ne pose pas de Cache-Control sur un endpoint hors liste', async () => {
    const res = await request(app).get('/api/health');

    expect(res.headers['cache-control']).toBeUndefined();
  });

  it('expose GET /api/rooms (paginé via fetchAllRows)', async () => {
    const res = await request(app).get('/api/public/rooms');

    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('expose GET /api/rooms/popular', async () => {
    const res = await request(app).get('/api/public/rooms/popular');

    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('expose GET /api/public/reviews/featured', async () => {
    const res = await request(app).get('/api/public/reviews/featured');

    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('expose GET /api/tourism (partition big/small) et le met en cache publiquement', async () => {
    const res = await request(app).get('/api/public/tourism?market=BJ');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ big: [], small: [] });
    expect(res.headers['cache-control']).toBe('public, max-age=0, stale-while-revalidate=300');
  });

  it('sert la surface publique canonique sans jeton (lectures)', async () => {
    const categories = await request(app).get('/api/public/categories');
    expect(categories.status).toBe(200);
    expect(categories.body).toEqual([]);
    expect(categories.headers.deprecation).toBeUndefined();
    expect(categories.headers['cache-control']).toBe('public, max-age=0, stale-while-revalidate=300');

    const rooms = await request(app).get('/api/public/rooms');
    expect(rooms.status).toBe(200);
    expect(rooms.body).toEqual([]);

    const featured = await request(app).get('/api/public/reviews/featured');
    expect(featured.status).toBe(200);
    expect(featured.body).toEqual([]);

    const tourism = await request(app).get('/api/public/tourism?market=CI');
    expect(tourism.status).toBe(200);
    expect(tourism.body).toEqual({ big: [], small: [] });

    const check = await request(app).get(
      '/api/public/reservations/check?room_id=room-1&date_debut=2027-01-10&date_fin=2027-01-12',
    );
    expect(check.status).toBe(200);
    expect(typeof check.body.hasConflict).toBe('boolean');
  });

  it('n’expose ni écriture ni route d’un autre acteur sur /api/public', async () => {
    expect((await request(app).post('/api/public/categories').send({ title: 'x' })).status).toBe(404);
    expect((await request(app).post('/api/public/rooms').send({})).status).toBe(404);
    expect((await request(app).post('/api/public/reviews').send({})).status).toBe(404);
    expect((await request(app).get('/api/public/reviews/mine')).status).toBe(404);
  });

  it('refuse /api/gerant/profile sans jeton Clerk', async () => {
    const res = await request(app).get('/api/gerant/profile');

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Token d'authentification manquant" });
  });

  it('refuse /api/gerant/rooms/mine sans jeton Clerk', async () => {
    const res = await request(app).get('/api/gerant/rooms/mine');

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Token d'authentification manquant" });
  });

  it('compte les écritures /api (401 mais en-têtes de rate limit draft-7)', async () => {
    const res = await request(app).post('/api/admin/categories');

    expect(res.status).toBe(401);
    expect(res.headers.ratelimit).toContain('limit=200');
    expect(res.headers['ratelimit-policy']).toBe('200;w=900');
  });

  it('autorise l’origine de développement et refuse les autres', async () => {
    const allowed = await request(app).get('/api/health').set('Origin', 'http://localhost:5173');
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(allowed.headers['access-control-allow-credentials']).toBe('true');

    const refused = await request(app).get('/api/health').set('Origin', 'https://evil.test');
    expect(refused.status).toBe(200);
    expect(refused.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('autorise les préflights OPTIONS /api', async () => {
    const res = await request(app)
      .options('/api/health')
      .set('Origin', 'http://localhost:5173')
      .set('Access-Control-Request-Method', 'POST');

    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(res.headers['access-control-allow-methods']).toContain('POST');
  });

  it('répond 404 sur une route /api inconnue', async () => {
    const res = await request(app).get('/api/inconnue');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Route introuvable' });
  });

  it('répond 404 hors /api', async () => {
    const res = await request(app).get('/route-inconnue');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Route introuvable' });
  });

  it('transforme une erreur la base en 500 masqué', async () => {
    const fromPublic = dbState.mocks!.dbPublic.from;
    fromPublic.mockImplementation(() => {
      throw new Error('connexion refusée');
    });

    try {
      const res = await request(app).get('/api/public/banners');

      expect(res.status).toBe(500);
      expect(res.body).toEqual({ error: 'Erreur interne du serveur' });
    } finally {
      fromPublic.mockImplementation(emptyChain);
    }
  });

  it('répond 400 à un corps JSON malformé', async () => {
    const res = await request(app)
      .post('/api/public/newsletter')
      .set('Content-Type', 'application/json')
      .send('{"email":');

    expect(res.status).toBe(400);
    expect(typeof res.body.error).toBe('string');
    expect(res.body.error.length).toBeGreaterThan(0);
  });

  it("n'expose plus l'ancien webhook premium", async () => {
    const res = await request(app)
      .post('/api/premium/webhook')
      .send({ name: 'transaction.approved' });

    expect(res.status).toBe(404);
  });

  it('accepte 10 inscriptions newsletter puis renvoie 429 à la 11e', async () => {
    for (let index = 0; index < 10; index++) {
      const res = await request(app).post('/api/public/newsletter').send({ email: `lecteur${index}@test.ci` });
      expect(res.status).toBe(200);
    }

    const blocked = await request(app).post('/api/public/newsletter').send({ email: 'onzieme@test.ci' });

    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({
      error: 'Trop de requêtes, veuillez réessayer plus tard',
      code: 'RATE_LIMITED',
    });
    expect(blocked.headers['retry-after']).toBeDefined();
  });

  it('compresse en gzip les réponses plus lourdes que le seuil', async () => {
    const rooms = Array.from({ length: 20 }, (_, index) => ({
      id: `room-${index}`,
      title: `Chambre ${index} avec vue sur la lagune`,
      description: 'Description volontairement longue pour dépasser le seuil de compression. '.repeat(3),
    }));
    const fromPublic = dbState.mocks!.dbPublic.from;
    fromPublic.mockImplementation(() => fakeChain({ data: rooms, error: null }));

    try {
      const res = await request(app).get('/api/public/rooms').set('Accept-Encoding', 'gzip');

      expect(res.status).toBe(200);
      expect(res.headers['content-encoding']).toBe('gzip');
      expect(res.body).toHaveLength(20);
      expect(res.body[0].id).toBe('room-0');
    } finally {
      fromPublic.mockImplementation(emptyChain);
    }
  });

  it('épuise le quota d’écritures /api (200 par fenêtre de 15 min)', async () => {
    const statuses: number[] = [];
    let blockedBody: { error?: string } = {};
    let blockedRateLimit = '';

    for (let attempt = 0; attempt < 210 && statuses.at(-1) !== 429; attempt++) {
      const res = await request(app).post('/api/admin/categories');
      statuses.push(res.status);
      if (res.status === 429) {
        blockedBody = res.body;
        blockedRateLimit = res.headers.ratelimit ?? '';
      }
    }

    expect(statuses.at(-1)).toBe(429);
    expect(statuses.slice(0, -1).every((status) => status === 401)).toBe(true);
    expect(blockedBody).toEqual({ error: 'Trop de requêtes, veuillez réessayer plus tard' });
    expect(blockedRateLimit).toContain('remaining=0');
  }, 30000);

  it('la connexion (/api/auth/*) échappe au quota global d’écritures', async () => {
    // Épuise le quota global « write » (200 / 15 min / IP), comme le test
    // précédent le fait déjà dans cette même app (store mémoire partagé).
    let last = 0;
    for (let attempt = 0; attempt < 210 && last !== 429; attempt++) {
      last = (await request(app).post('/api/categories')).status;
    }
    expect(last).toBe(429);

    // La route de connexion ne consomme pas ce quota : sans jeton elle répond
    // 401 (authentification manquante), JAMAIS 429 — se connecter ne peut pas
    // être bloqué par les écritures d'autres utilisateurs / du tracking.
    const auth = await request(app)
      .post('/api/auth/bootstrap')
      .send({ role: 'gerant', market: 'CI' });

    expect(auth.status).toBe(401);
  }, 30000);
});

describe('montage de src/index.ts en production', () => {
  let prodApp: Express;

  /**
   * Importe `src/index.ts` en s'attendant à un refus de démarrage.
   * `process.exit` lève pour interrompre l'import, comme un vrai arrêt.
   */
  async function expectStartupRefused(): Promise<void> {
    const exitSpy = vi.spyOn(process, 'exit');
    exitSpy.mockImplementation(() => {
      throw new Error('process.exit intercepté');
    });
    vi.resetModules();

    let importFailed = false;
    try {
      await importIndex();
    } catch {
      importFailed = true;
    }

    expect(importFailed).toBe(true);
    expect(exitSpy).toHaveBeenCalledWith(1);
    exitSpy.mockRestore();
  }

  beforeAll(async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('ALLOWED_ORIGINS', 'https://app.linkehoo.com');
    vi.stubEnv('APP_PUBLIC_URL', 'https://app.linkehoo.com');
    // La validation des photos exige une base publique connue et le contrôle
    // de pertinence ne doit jamais être désactivé en production.
    vi.stubEnv('STORAGE_PUBLIC_BASE_URL', 'https://app.linkehoo.com/media');
    vi.stubEnv('IMAGE_CHECK_MODE', 'strict');
    // resetModules : sans ça, `import('./index')` est servi depuis le cache et
    // le second montage garderait la configuration CORS du premier.
    vi.resetModules();
    const indexModule = await importIndex();
    prodApp = indexModule.default;
  }, 20000);

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it('n’accepte que les origines déclarées', async () => {
    const allowed = await request(prodApp).get('/api/health').set('Origin', 'https://app.linkehoo.com');

    expect(allowed.status).toBe(200);
    expect(allowed.headers['access-control-allow-origin']).toBe('https://app.linkehoo.com');
    expect(allowed.headers['access-control-allow-credentials']).toBe('true');
  });

  it('refuse l’origine de développement par défaut', async () => {
    const refused = await request(prodApp).get('/api/health').set('Origin', 'http://localhost:5173');

    expect(refused.status).toBe(200);
    expect(refused.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('interrompt le démarrage si APP_PUBLIC_URL manquant en production', async () => {
    vi.stubEnv('APP_PUBLIC_URL', '');
    try {
      await expectStartupRefused();
    } finally {
      vi.stubEnv('APP_PUBLIC_URL', 'https://app.linkehoo.com');
    }
  });

  it('interrompt le démarrage si STORAGE_PUBLIC_BASE_URL manquant en production', async () => {
    vi.stubEnv('STORAGE_PUBLIC_BASE_URL', '');
    try {
      await expectStartupRefused();
    } finally {
      vi.stubEnv('STORAGE_PUBLIC_BASE_URL', 'https://app.linkehoo.com/media');
    }
  });

  it('interrompt le démarrage si IMAGE_CHECK_MODE=off en production', async () => {
    vi.stubEnv('IMAGE_CHECK_MODE', 'off');
    try {
      await expectStartupRefused();
    } finally {
      vi.stubEnv('IMAGE_CHECK_MODE', 'strict');
    }
  });

  it('interrompt le démarrage si IMAGE_CHECK_MODE=lenient en production', async () => {
    vi.stubEnv('IMAGE_CHECK_MODE', 'lenient');
    try {
      await expectStartupRefused();
    } finally {
      vi.stubEnv('IMAGE_CHECK_MODE', 'strict');
    }
  });
});

describe('montage de src/index.ts derrière un reverse proxy', () => {
  let proxyApp: Express;

  beforeAll(async () => {
    vi.stubEnv('TRUST_PROXY', '2');
    vi.resetModules();
    const indexModule = await importIndex();
    proxyApp = indexModule.default;
  }, 20000);

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it('active trust proxy avec le nombre de sauts déclaré', async () => {
    expect(proxyApp.get('trust proxy')).toBe(2);

    const res = await request(proxyApp).get('/api/health');
    expect(res.status).toBe(200);
  });

  it('interrompt le démarrage si TRUST_PROXY est invalide', async () => {
    const exitSpy = vi.spyOn(process, 'exit');
    exitSpy.mockImplementation(() => {
      throw new Error('process.exit intercepté');
    });
    vi.stubEnv('TRUST_PROXY', 'vrai');
    vi.resetModules();

    let importFailed = false;
    try {
      await importIndex();
    } catch {
      importFailed = true;
    }

    const exitCalls = exitSpy.mock.calls.length;
    const exitCode = exitSpy.mock.calls[0]?.[0];
    exitSpy.mockRestore();
    vi.unstubAllEnvs();

    expect(importFailed).toBe(true);
    expect(exitCalls).toBe(1);
    expect(exitCode).toBe(1);
  });
});
