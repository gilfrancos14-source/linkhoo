import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../config/distanceProvider', () => ({
  getResolvedGoogleMapsDistanceConfig: vi.fn(),
  getResolvedOpenRouteServiceConfig: vi.fn(),
}));

import {
  getResolvedGoogleMapsDistanceConfig,
  getResolvedOpenRouteServiceConfig,
} from '../../config/distanceProvider';
import { getConfiguredRoutingProviders } from './providerSelection';

const googleMock = vi.mocked(getResolvedGoogleMapsDistanceConfig);
const orsMock = vi.mocked(getResolvedOpenRouteServiceConfig);

function configure(opts: { google?: boolean; ors?: boolean; mode?: 'off' | 'fallback' | 'primary_africa' } = {}) {
  googleMock.mockResolvedValue({
    enabled: opts.google ?? true,
    apiKey: (opts.google ?? true) ? 'google-key' : '',
    timeoutMs: 2000,
    browserApiKey: '',
    mobileApiKey: '',
    iosApiKey: '',
  } as any);
  orsMock.mockResolvedValue({
    enabled: opts.ors ?? true,
    apiKey: (opts.ors ?? true) ? 'ors-key' : '',
    timeoutMs: 2000,
    baseUrl: 'https://api.heigit.org/openrouteservice',
    mode: opts.mode ?? 'primary_africa',
  } as any);
}

describe('getConfiguredRoutingProviders', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('place ORS en primaire pour un marché africain en mode primary_africa', async () => {
    configure({ mode: 'primary_africa' });
    const providers = await getConfiguredRoutingProviders('CI');
    expect(providers.map((p) => p.name)).toEqual(['ors', 'google']);
  });

  it('garde Google en primaire pour un marché non africain en mode primary_africa', async () => {
    configure({ mode: 'primary_africa' });
    const providers = await getConfiguredRoutingProviders('FR');
    expect(providers.map((p) => p.name)).toEqual(['google', 'ors']);
  });

  it('place Google en primaire en mode fallback', async () => {
    configure({ mode: 'fallback' });
    const providers = await getConfiguredRoutingProviders('CI');
    expect(providers.map((p) => p.name)).toEqual(['google', 'ors']);
  });

  it('ignore ORS en mode off', async () => {
    configure({ mode: 'off' });
    const providers = await getConfiguredRoutingProviders('CI');
    expect(providers.map((p) => p.name)).toEqual(['google']);
  });

  it('retourne une liste vide si aucun provider n’est configuré', async () => {
    configure({ google: false, ors: false, mode: 'primary_africa' });
    const providers = await getConfiguredRoutingProviders('CI');
    expect(providers).toEqual([]);
  });
});
