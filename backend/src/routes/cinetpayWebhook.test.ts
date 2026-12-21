import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import cinetpayWebhookRouter from './cinetpayWebhook';
import { CinetpayApiError } from '../payments/cinetpay/client';
import { computeCinetpayToken } from '../payments/cinetpay/signature';
import { processCinetpayNotify } from '../payments/cinetpay/webhooks';

vi.mock('../payments/cinetpay/webhooks', () => ({
  processCinetpayNotify: vi.fn(),
}));

const ENV: Record<string, string> = {
  CINETPAY_API_KEY: 'cinetpay_api_key_test',
  CINETPAY_SITE_ID: 'site_1',
  CINETPAY_SECRET_KEY: 'secret_test',
  CINETPAY_ENV: 'sandbox',
  PAYMENTS_APPLY_EVENTS: 'true',
};

const app = express();
app.use(
  '/api/payments/cinetpay',
  express.urlencoded({ extended: false }),
  express.json(),
  cinetpayWebhookRouter,
);

function notifyPayload(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    cpm_site_id: 'site_1',
    cpm_trans_id: 'PAY-2026-ABC123',
    cpm_trans_date: '2026-12-19 10:00:00',
    cpm_amount: '5000',
    cpm_currency: 'XOF',
    signature: 'SIG',
    payment_method: 'OM',
    cel_phone_num: '0700000000',
    cpm_phone_prefixe: '225',
    cpm_language: 'fr',
    cpm_version: 'V4',
    cpm_payment_config: 'SINGLE',
    cpm_page_action: 'PAYMENT',
    cpm_custom: 'custom',
    cpm_designation: 'Reservation',
    cpm_error_message: '00',
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const [key, value] of Object.entries(ENV)) process.env[key] = value;
  vi.mocked(processCinetpayNotify).mockResolvedValue({ handled: true });
});

afterEach(() => {
  for (const key of Object.keys(ENV)) delete process.env[key];
});

describe('webhook CinetPay', () => {
  it('répond 200 au ping GET', async () => {
    const res = await request(app).get('/api/payments/cinetpay/notify');
    expect(res.status).toBe(200);
  });

  it('accepte un POST form-urlencoded signé et traite la notification', async () => {
    const payload = notifyPayload();
    const token = computeCinetpayToken(payload, ENV.CINETPAY_SECRET_KEY);

    const res = await request(app)
      .post('/api/payments/cinetpay/notify')
      .set('x-token', token)
      .type('form')
      .send(payload);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'processed', handled: true });
    expect(processCinetpayNotify).toHaveBeenCalledWith(
      expect.objectContaining({
        cpm_trans_id: 'PAY-2026-ABC123',
        cpm_site_id: 'site_1',
        cpm_amount: '5000',
      }),
    );
  });

  it('rejette une signature absente ou invalide en 401', async () => {
    const payload = notifyPayload();

    const missing = await request(app)
      .post('/api/payments/cinetpay/notify')
      .type('form')
      .send(payload);
    expect(missing.status).toBe(401);

    const invalid = await request(app)
      .post('/api/payments/cinetpay/notify')
      .set('x-token', 'deadbeef')
      .type('form')
      .send(payload);
    expect(invalid.status).toBe(401);
    expect(processCinetpayNotify).not.toHaveBeenCalled();
  });

  it('rejette un site_id différent même avec une signature valide', async () => {
    const payload = notifyPayload({ cpm_site_id: 'autre_site' });
    const token = computeCinetpayToken(payload, ENV.CINETPAY_SECRET_KEY);

    const res = await request(app)
      .post('/api/payments/cinetpay/notify')
      .set('x-token', token)
      .type('form')
      .send(payload);

    expect(res.status).toBe(400);
    expect(processCinetpayNotify).not.toHaveBeenCalled();
  });

  it('acquitte sans traiter quand PAYMENTS_APPLY_EVENTS est désactivé', async () => {
    process.env.PAYMENTS_APPLY_EVENTS = 'false';
    const payload = notifyPayload();
    const token = computeCinetpayToken(payload, ENV.CINETPAY_SECRET_KEY);

    const res = await request(app)
      .post('/api/payments/cinetpay/notify')
      .set('x-token', token)
      .type('form')
      .send(payload);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ignored' });
    expect(processCinetpayNotify).not.toHaveBeenCalled();
  });

  it('renvoie 502 sur erreur technique CinetPay pour déclencher un rejeu', async () => {
    vi.mocked(processCinetpayNotify).mockRejectedValue(
      new CinetpayApiError('timeout', 408),
    );
    const payload = notifyPayload();
    const token = computeCinetpayToken(payload, ENV.CINETPAY_SECRET_KEY);

    const res = await request(app)
      .post('/api/payments/cinetpay/notify')
      .set('x-token', token)
      .type('form')
      .send(payload);

    expect(res.status).toBe(502);
  });
});
