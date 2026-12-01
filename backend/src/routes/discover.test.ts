import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import discoverRouter, { nextWeekendDates } from './discover';
import { supabaseAdmin, supabasePublic } from '../config/supabase';
import {
  marketFromRequest,
  nearestMarketFromRequest,
  nearestMarketsFromRequest,
} from '../services/geoIp';
import {
  buildTestApp,
  fakeChain,
  useSupabaseTables,
} from '../testHelpers/supertestApp';

vi.mock('../config/supabase', async () => {
  const helper = await import('../testHelpers/supertestApp');
  return helper.createSupabaseMock();
});

vi.mock('../services/geoIp', () => ({
  marketFromRequest: vi.fn(),
  nearestMarketFromRequest: vi.fn(),
  nearestMarketsFromRequest: vi.fn(),
}));

const app = buildTestApp('/api/discover', discoverRouter);

const ROOM = {
  id: 'room-1',
  title: 'Studio Cocody',
  img: '/images/room.jpg',
  ville: 'Abidjan',
  market: 'CI',
};

describe('GET /api/discover/local-rooms', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useSupabaseTables(supabasePublic.from, {
      rooms: fakeChain({ data: [ROOM], error: null }),
    });
  });

  it('renvoie une liste vide si le pays est inconnu', async () => {
    vi.mocked(marketFromRequest).mockResolvedValue({ market: null, countryCode: null, status: 'unknown' });

    const res = await request(app).get('/api/discover/local-rooms');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ market: null, rooms: [] });
    expect(supabaseAdmin.from).not.toHaveBeenCalled();
  });

  it('renvoie les chambres du marché détecté', async () => {
    vi.mocked(marketFromRequest).mockResolvedValue({ market: 'CI', countryCode: 'CI', status: 'ok' });

    const res = await request(app).get('/api/discover/local-rooms?limit=2');

    expect(res.status).toBe(200);
    expect(res.body.market).toBe('CI');
    expect(res.body.rooms).toHaveLength(1);
    expect(res.body.rooms[0].title).toBe('Studio Cocody');
  });

  it('refuse un limit hors bornes', async () => {
    const res = await request(app).get('/api/discover/local-rooms?limit=99');
    expect(res.status).toBe(400);
  });
});

describe('GET /api/discover/market', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renvoie le marché détecté sans interroger Supabase', async () => {
    vi.mocked(marketFromRequest).mockResolvedValue({ market: 'BJ', countryCode: 'BJ', status: 'ok' });

    const res = await request(app).get('/api/discover/market');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ market: 'BJ', countryCode: 'BJ' });
    expect(supabasePublic.from).not.toHaveBeenCalled();
  });

  it('renvoie null quand le pays est inconnu', async () => {
    vi.mocked(marketFromRequest).mockResolvedValue({ market: null, countryCode: null, status: 'unknown' });

    const res = await request(app).get('/api/discover/market');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ market: null, countryCode: null });
  });

  it('honore ?market= hors production pour simuler un visiteur', async () => {
    const res = await request(app).get('/api/discover/market?market=sn');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ market: 'SN', countryCode: 'SN', status: 'unknown' });
    expect(marketFromRequest).not.toHaveBeenCalled();
  });

  it('refuse un marché inconnu', async () => {
    const res = await request(app).get('/api/discover/market?market=zz');

    expect(res.status).toBe(400);
  });
});

describe('GET /api/discover/neighbor-rooms', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useSupabaseTables(supabasePublic.from, {
      rooms: fakeChain({ data: [ROOM], error: null }),
    });
  });

  it('renvoie les chambres du pays voisin', async () => {
    vi.mocked(nearestMarketFromRequest).mockResolvedValue({
      market: 'BJ',
      ownMarket: 'CI',
    });

    const res = await request(app).get('/api/discover/neighbor-rooms');

    expect(res.status).toBe(200);
    expect(res.body.market).toBe('BJ');
    expect(res.body.rooms).toHaveLength(1);
  });

  it('renvoie une liste vide si aucun voisin n’est trouvé', async () => {
    vi.mocked(nearestMarketFromRequest).mockResolvedValue({
      market: null,
      ownMarket: 'CI',
    });

    const res = await request(app).get('/api/discover/neighbor-rooms');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ market: null, rooms: [] });
  });
});

describe('nextWeekendDates', () => {
  it('prend le samedi et le dimanche à venir', () => {
    expect(nextWeekendDates(new Date('2026-11-23T10:00:00Z'))).toEqual({
      arrivee: '2026-11-28',
      depart: '2026-11-30',
    });
  });

  it('conserve le week-end en cours le samedi, attend le suivant le dimanche', () => {
    expect(nextWeekendDates(new Date('2026-11-28T10:00:00Z')).arrivee).toBe('2026-11-28');
    expect(nextWeekendDates(new Date('2026-11-29T10:00:00Z')).arrivee).toBe('2026-12-05');
  });
});

describe('GET /api/discover/weekend-rooms', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useSupabaseTables(supabasePublic.from, {
      rooms: fakeChain({
        data: [
          { ...ROOM, id: 'libre' },
          { ...ROOM, id: 'occupe' },
        ],
        error: null,
      }),
    });
    useSupabaseTables(supabaseAdmin.from, {
      reservations: fakeChain({
        data: [{ room_id: 'occupe' }],
        error: null,
      }),
    });
  });

  it('prend le 2ᵉ marché et exclut les chambres réservées le week-end', async () => {
    vi.mocked(nearestMarketsFromRequest).mockResolvedValue({
      markets: ['TG', 'BJ'],
      ownMarket: 'CI',
    });

    const res = await request(app).get('/api/discover/weekend-rooms?limit=2');

    expect(res.status).toBe(200);
    expect(res.body.market).toBe('BJ');
    expect(res.body.rooms).toHaveLength(1);
    expect(res.body.rooms[0].id).toBe('libre');
  });
});

describe('GET /api/discover/top-cities', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(marketFromRequest).mockResolvedValue({
      market: 'CI',
      countryCode: 'CI',
      status: 'ok',
    });
    useSupabaseTables(supabasePublic.from, {
      rooms: fakeChain({
        data: [
          { market: 'BJ', ville: 'Cotonou', disponible: true, img: '/images/a.webp' },
          { market: 'BJ', ville: 'Cotonou', disponible: true, img: '/images/b.webp' },
          { market: 'CI', ville: 'Abidjan', disponible: true, img: '/images/c.webp' },
          { market: 'CI', ville: 'Abidjan', disponible: false, img: '/images/d.webp' },
          { market: 'CI', ville: 'Bouaké', disponible: true, img: '/images/e.webp' },
          { market: 'CI', ville: null, disponible: true, img: '/images/f.webp' },
        ],
        error: null,
      }),
    });
  });

  it('met les villes du marché détecté en premier, puis classe par logements', async () => {
    const res = await request(app).get('/api/discover/top-cities?limit=4');

    expect(res.status).toBe(200);
    expect(res.body.cities).toEqual([
      { market: 'CI', ville: 'Abidjan', count: 1 },
      { market: 'CI', ville: 'Bouaké', count: 1 },
      { market: 'BJ', ville: 'Cotonou', count: 2 },
    ]);
  });

  it('honore ?market= hors production pour simuler un visiteur', async () => {
    const res = await request(app).get('/api/discover/top-cities?limit=4&market=bj');

    expect(res.status).toBe(200);
    expect(res.body.cities[0]).toEqual({ market: 'BJ', ville: 'Cotonou', count: 2 });
    expect(marketFromRequest).not.toHaveBeenCalled();
  });
});

describe('GET /api/discover/city-rooms', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useSupabaseTables(supabasePublic.from, {
      rooms: fakeChain({
        data: [{ id: 'r1', title: 'Studio Cotonou', market: 'BJ', ville: 'Cotonou' }],
        error: null,
      }),
    });
  });

  it('renvoie les logements de la ville demandée', async () => {
    const res = await request(app).get('/api/discover/city-rooms?market=bj&ville=Cotonou&limit=3');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ market: 'BJ', ville: 'Cotonou' });
    expect(res.body.rooms).toHaveLength(1);
  });

  it('refuse un marché inconnu', async () => {
    const res = await request(app).get('/api/discover/city-rooms?market=zz&ville=Cotonou');
    expect(res.status).toBe(400);
  });
});
