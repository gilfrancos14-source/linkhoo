import { afterAll, describe, expect, it } from 'vitest';
import { lookupLocal, verifyCountry } from './geoVerification';

const previous = process.env.GEOIP_DISABLE_LOCAL;
process.env.GEOIP_DISABLE_LOCAL = '0';

afterAll(() => {
  if (previous === undefined) delete process.env.GEOIP_DISABLE_LOCAL;
  else process.env.GEOIP_DISABLE_LOCAL = previous;
});

describe('vérification géographique multi-signaux', () => {
  it('résout le pays via la base MMDB locale', async () => {
    const geo = await lookupLocal('8.8.8.8');
    expect(geo.countryCode).toBe('US');
    expect(geo.timezone).toBeTruthy();
  });

  it('bloque quand le pays de l’IP ne correspond pas au pays déclaré', async () => {
    const result = await verifyCountry({
      ip: '8.8.8.8',
      declaredCountry: 'CI',
      timezone: 'Africa/Abidjan',
      languages: 'fr-FR,fr',
    });
    expect(result.status).toBe('blocked');
    expect(result.countryCode).toBe('US');
  });

  it('accepte quand pays, fuseau et langue sont cohérents', async () => {
    const geo = await lookupLocal('8.8.8.8');
    const result = await verifyCountry({
      ip: '8.8.8.8',
      declaredCountry: 'US',
      timezone: geo.timezone ?? undefined,
      languages: 'en-US,en',
    });
    expect(result.status).toBe('ok');
    expect(result.confidence).toBe('high');
  });

  it('demande étude quand le fuseau est incohérent', async () => {
    const result = await verifyCountry({
      ip: '154.68.0.1', // IP ivoirienne réelle de la base locale
      declaredCountry: 'CI',
      timezone: 'Africa/Lagos',
      languages: 'fr-FR,fr',
    });
    expect(result.status).toBe('review');
    expect(result.reasons.some((reason) => reason.startsWith('fuseau:'))).toBe(true);
  });
});
