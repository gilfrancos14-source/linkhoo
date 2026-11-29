import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request } from 'express';
import {
  clientIp,
  lookupCountry,
  marketFromRequest,
  nearestMarketFromRequest,
} from './geoIp';

function reqWithIp(ip: string): Request {
  return { ip, socket: { remoteAddress: ip } } as unknown as Request;
}

describe('geoIp', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('ignore les IP privées et locales', () => {
    expect(clientIp(reqWithIp('127.0.0.1'))).toBeNull();
    expect(clientIp(reqWithIp('::1'))).toBeNull();
    expect(clientIp(reqWithIp('192.168.1.4'))).toBeNull();
    expect(clientIp(reqWithIp('10.0.0.2'))).toBeNull();
  });

  it('nettoie le préfixe IPv4-mappé IPv6', () => {
    expect(clientIp(reqWithIp('::ffff:123.45.67.89'))).toBe('123.45.67.89');
  });

  it("lit l'IP réelle dans X-Real-IP quand req.ip est celle du proxy", () => {
    const req = {
      ip: '172.18.0.5',
      socket: { remoteAddress: '172.18.0.5' },
      headers: { 'x-real-ip': '123.45.67.90' },
    } as unknown as Request;

    expect(clientIp(req)).toBe('123.45.67.90');
  });

  it('préfère CF-Connecting-IP à X-Real-IP quand un CDN est devant nginx', () => {
    const req = {
      ip: '172.18.0.5',
      socket: { remoteAddress: '172.18.0.5' },
      headers: {
        'x-real-ip': '123.45.67.200', // IP du CDN
        'cf-connecting-ip': '123.45.67.201', // IP du visiteur
      },
    } as unknown as Request;

    expect(clientIp(req)).toBe('123.45.67.201');
  });

  it('lit le premier X-Forwarded-For public quand les autres sources sont privées', () => {
    const req = {
      ip: '127.0.0.1',
      socket: { remoteAddress: '127.0.0.1' },
      headers: { 'x-forwarded-for': '123.45.67.91, 172.18.0.5' },
    } as unknown as Request;

    expect(clientIp(req)).toBe('123.45.67.91');
  });

  it('résout le pays via ipwho.is puis le marché', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, country_code: 'ci' }),
    });

    const country = await lookupCountry('123.45.67.89');
    const result = await marketFromRequest(reqWithIp('123.45.67.89'));

    expect(country).toBe('CI');
    expect(result).toEqual({ countryCode: 'CI', market: 'CI', status: 'unknown' });
  });

  it('ne renvoie aucun marché pour un pays non couvert', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, country_code: 'US' }),
    });

    expect(await marketFromRequest(reqWithIp('8.8.8.8'))).toEqual({
      countryCode: 'US',
      market: null,
      status: 'unknown',
    });
  });

  it('affiche le marché CI par défaut en développement', async () => {
    vi.stubEnv('NODE_ENV', 'development');

    expect(await marketFromRequest(reqWithIp('127.0.0.1'))).toEqual({
      market: 'CI',
      countryCode: 'CI',
      status: 'unknown',
    });
  });

  it('reprend le second fournisseur quand le premier est indisponible', async () => {
    fetchMock.mockImplementation((url: string) =>
      url.includes('ipwho.is')
        ? Promise.resolve({ ok: false })
        : Promise.resolve({ ok: true, json: async () => ({ country_code: 'bj' }) }),
    );

    expect(await lookupCountry('123.45.67.100')).toBe('BJ');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("détecte le Bénin via X-Real-IP derrière un proxy", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, country_code: 'BJ' }),
    });
    const req = {
      ip: '172.18.0.5',
      socket: { remoteAddress: '172.18.0.5' },
      headers: { 'x-real-ip': '123.45.67.101' },
    } as unknown as Request;

    expect(await marketFromRequest(req)).toEqual({ countryCode: 'BJ', market: 'BJ', status: 'unknown' });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://ipwho.is/123.45.67.101',
      expect.anything(),
    );
  });

  it('ne bloque pas si le service est indisponible', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));

    expect(await lookupCountry('123.45.67.99')).toBeNull();
    expect(await marketFromRequest(reqWithIp('123.45.67.99'))).toEqual({
      countryCode: null,
      market: null,
      status: 'unknown',
    });
  });
});

describe('nearestMarketFromRequest', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    vi.stubEnv('NODE_ENV', 'production');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('choisit le pays voisin le plus proche en excluant le sien', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        country_code: 'CI',
        latitude: 5.36,
        longitude: -4.008,
      }),
    });

    const result = await nearestMarketFromRequest(reqWithIp('123.45.67.77'));

    expect(result.ownMarket).toBe('CI');
    expect(result.market).toBe('TG');
  });
});

it('en production, ne devine pas le voisin sans coordonnées IP', async () => {
  vi.stubGlobal('fetch', vi.fn());
  vi.stubEnv('NODE_ENV', 'production');
  vi.mocked(fetch).mockResolvedValue({
    ok: true,
    json: async () => ({ success: true, country_code: 'CI' }),
  } as unknown as Response);

  const result = await nearestMarketFromRequest(reqWithIp('123.45.67.88'));

  expect(result).toEqual({ market: null, ownMarket: 'CI' });
});
