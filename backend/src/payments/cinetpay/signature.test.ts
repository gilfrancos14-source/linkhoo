import { describe, expect, it } from 'vitest';
import {
  buildCinetpaySignaturePayload,
  computeCinetpayToken,
  verifyCinetpayToken,
} from './signature';

const PAYLOAD = {
  cpm_site_id: '123456',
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
};

describe('signature CinetPay', () => {
  it('concatène les champs dans l’ordre imposé par CinetPay', () => {
    expect(buildCinetpaySignaturePayload(PAYLOAD)).toBe(
      '123456PAY-2026-ABC1232026-12-19 10:00:005000XOFSIGOM0700000000225frV4SINGLEPAYMENTcustomReservation00',
    );
  });

  it('produit un HMAC-SHA256 hexadécimal stable et vérifiable', () => {
    const token = computeCinetpayToken(PAYLOAD, 'secret_test');
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyCinetpayToken(PAYLOAD, token, 'secret_test')).toBe(true);
    expect(verifyCinetpayToken(PAYLOAD, token.toUpperCase(), 'secret_test')).toBe(true);
  });

  it('rejette une signature invalide, absente ou un secret différent', () => {
    const token = computeCinetpayToken(PAYLOAD, 'secret_test');
    expect(verifyCinetpayToken(PAYLOAD, token, 'autre_secret')).toBe(false);
    expect(verifyCinetpayToken(PAYLOAD, undefined, 'secret_test')).toBe(false);
    expect(verifyCinetpayToken(PAYLOAD, 'zzzz', 'secret_test')).toBe(false);
    expect(
      verifyCinetpayToken({ ...PAYLOAD, cpm_amount: '9999' }, token, 'secret_test'),
    ).toBe(false);
  });
});
