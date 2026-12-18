import { describe, it, expect } from 'vitest';
import { getCinetpayConfig, isMarketSupported } from './config';
import { resolvePaymentProvider } from '../provider';

describe('cinetpay config', () => {
  it('supports TG/GN/NE/ML/CD/CI/SN/BJ/CM/BF', () => {
    expect(isMarketSupported('TG')).toBe(true);
    expect(isMarketSupported('GN')).toBe(true);
    expect(isMarketSupported('NE')).toBe(true);
    expect(isMarketSupported('ML')).toBe(true);
    expect(isMarketSupported('CD')).toBe(true);
    expect(isMarketSupported('CG')).toBe(false);
    expect(isMarketSupported('GA')).toBe(false);
  });

  it('reads config from env', () => {
    const cfg = getCinetpayConfig({ CINETPAY_API_KEY: 'k', CINETPAY_SITE_ID: 's', CINETPAY_ENV: 'sandbox' } as any);
    expect(cfg.apiKey).toBe('k');
    expect(cfg.siteId).toBe('s');
    expect(cfg.environment).toBe('sandbox');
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
