import { describe, it, expect } from 'vitest';
import { getCinetpayConfig, isMarketSupported } from './config';
import { resolvePaymentProvider } from '../provider';

describe('cinetpay config', () => {
  it('supports TG/GN/ML/CD/CI/SN/BJ/CM/BF mais pas CG/GA/NE', () => {
    expect(isMarketSupported('TG')).toBe(true);
    expect(isMarketSupported('GN')).toBe(true);
    expect(isMarketSupported('ML')).toBe(true);
    expect(isMarketSupported('CD')).toBe(true);
    expect(isMarketSupported('CI')).toBe(true);
    expect(isMarketSupported('SN')).toBe(true);
    expect(isMarketSupported('BJ')).toBe(true);
    expect(isMarketSupported('CM')).toBe(true);
    expect(isMarketSupported('BF')).toBe(true);
    expect(isMarketSupported('CG')).toBe(false);
    expect(isMarketSupported('GA')).toBe(false);
    expect(isMarketSupported('NE')).toBe(false);
  });

  it('reads config from env', () => {
    const cfg = getCinetpayConfig({
      CINETPAY_API_KEY: 'k',
      CINETPAY_SITE_ID: 's',
      CINETPAY_SECRET_KEY: 'secret',
      CINETPAY_ENV: 'sandbox',
    } as any);
    expect(cfg.apiKey).toBe('k');
    expect(cfg.siteId).toBe('s');
    expect(cfg.secretKey).toBe('secret');
    expect(cfg.environment).toBe('sandbox');
  });

  it('refuse une configuration incomplète', () => {
    expect(() =>
      getCinetpayConfig({ CINETPAY_API_KEY: 'k', CINETPAY_SITE_ID: 's' } as any),
    ).toThrowError(/CINETPAY_SECRET_KEY/);
  });

  it('interdit le sandbox en production', () => {
    expect(() =>
      getCinetpayConfig({
        NODE_ENV: 'production',
        CINETPAY_API_KEY: 'k',
        CINETPAY_SITE_ID: 's',
        CINETPAY_SECRET_KEY: 'secret',
        CINETPAY_ENV: 'sandbox',
      } as any),
    ).toThrowError(/sandbox/i);
  });
});

describe('provider resolver', () => {
  it('routes CG/GA to pawapay and others to cinetpay when supported', () => {
    expect(resolvePaymentProvider('CG')).toBe('pawapay');
    expect(resolvePaymentProvider('GA')).toBe('pawapay');
    expect(resolvePaymentProvider('TG')).toBe('cinetpay');
    expect(resolvePaymentProvider('GN')).toBe('cinetpay');
    expect(resolvePaymentProvider('CI')).toBe('cinetpay');
  });
});
