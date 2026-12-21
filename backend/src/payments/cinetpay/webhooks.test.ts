import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dbAdmin } from '../../config/db';
import { fakeChain, useDbTables } from '../../testHelpers/supertestApp';
import { claimSucceededPayment } from '../service/applyEvent';
import { CinetpayClient } from './client';
import { processCinetpayNotify } from './webhooks';

vi.mock('../../config/db', async () => {
  const helper = await import('../../testHelpers/supertestApp');
  return helper.createDbMock();
});

vi.mock('../service/applyEvent', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../service/applyEvent')>();
  return { ...actual, claimSucceededPayment: vi.fn() };
});

vi.mock('./client', () => ({
  CinetpayClient: vi.fn(),
  CinetpayApiError: class extends Error {},
}));

const ENV: Record<string, string> = {
  CINETPAY_API_KEY: 'cinetpay_api_key_test',
  CINETPAY_SITE_ID: 'site_1',
  CINETPAY_SECRET_KEY: 'secret_test',
  CINETPAY_ENV: 'sandbox',
};

const PAYMENT = {
  id: 'pay-1',
  reference: 'PAY-2026-ABC123',
  purpose: 'booking',
  provider: 'cinetpay',
  amount: 5_000,
  currency: 'XOF',
  status: 'pending',
  fulfilled_at: null,
};

function mockCheckPayment(response: unknown): void {
  class MockCinetpayClient {
    checkPayment = vi.fn().mockResolvedValue(response);
  }
  vi.mocked(CinetpayClient).mockImplementation(MockCinetpayClient as unknown as typeof CinetpayClient);
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const [key, value] of Object.entries(ENV)) process.env[key] = value;
  vi.mocked(claimSucceededPayment).mockResolvedValue(undefined as never);
});

describe('processCinetpayNotify', () => {
  it('confirme un paiement ACCEPTED après vérification API et réclame via la RPC', async () => {
    const update = fakeChain({ data: null, error: null });
    useDbTables(dbAdmin.from, {
      payments: [fakeChain({ data: PAYMENT, error: null }), update],
    });
    mockCheckPayment({
      code: '00',
      message: 'SUCCES',
      data: {
        amount: '5000',
        currency: 'XOF',
        status: 'ACCEPTED',
        operator_id: 'op_123',
      },
    });

    const result = await processCinetpayNotify({ cpm_trans_id: PAYMENT.reference });

    expect(result).toEqual({ handled: true });
    expect(claimSucceededPayment).toHaveBeenCalledWith({
      reference: PAYMENT.reference,
      purpose: 'booking',
      providerPaymentId: 'op_123',
      amount: 5_000,
      currency: 'XOF',
    });
    expect(update.update).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'succeeded',
        cinetpay_status: 'ACCEPTED',
        provider_payment_id: 'op_123',
      }),
    );
  });

  it('marque REFUSED en échec sans réclamer', async () => {
    const update = fakeChain({ data: null, error: null });
    useDbTables(dbAdmin.from, {
      payments: [fakeChain({ data: PAYMENT, error: null }), update],
    });
    mockCheckPayment({
      code: '00',
      message: 'SUCCES',
      data: { status: 'REFUSED', amount: '5000', currency: 'XOF', description: 'Solde insuffisant' },
    });

    const result = await processCinetpayNotify({ cpm_trans_id: PAYMENT.reference });

    expect(result).toEqual({ handled: true });
    expect(claimSucceededPayment).not.toHaveBeenCalled();
    expect(update.update).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'failed',
        failure_code: 'cinetpay_refused',
        cinetpay_status: 'REFUSED',
      }),
    );
  });

  it('mappe CANCELLED en canceled', async () => {
    const update = fakeChain({ data: null, error: null });
    useDbTables(dbAdmin.from, {
      payments: [fakeChain({ data: PAYMENT, error: null }), update],
    });
    mockCheckPayment({ code: '00', data: { status: 'CANCELLED' } });

    await processCinetpayNotify({ cpm_trans_id: PAYMENT.reference });

    expect(update.update).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'canceled', cinetpay_status: 'CANCELLED' }),
    );
  });

  it('laisse PENDING / WAITING_FOR_CUSTOMER en attente', async () => {
    const update = fakeChain({ data: null, error: null });
    useDbTables(dbAdmin.from, {
      payments: [fakeChain({ data: PAYMENT, error: null }), update],
    });
    mockCheckPayment({ code: '00', data: { status: 'WAITING_FOR_CUSTOMER' } });

    await processCinetpayNotify({ cpm_trans_id: PAYMENT.reference });

    expect(claimSucceededPayment).not.toHaveBeenCalled();
    expect(update.update).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'pending', cinetpay_status: 'WAITING_FOR_CUSTOMER' }),
    );
  });

  it('ignore une notification de montant incohérent', async () => {
    const update = fakeChain({ data: null, error: null });
    useDbTables(dbAdmin.from, {
      payments: [fakeChain({ data: PAYMENT, error: null }), update],
    });
    mockCheckPayment({
      code: '00',
      data: { status: 'ACCEPTED', amount: '1000', currency: 'XOF' },
    });

    const result = await processCinetpayNotify({ cpm_trans_id: PAYMENT.reference });

    expect(result).toEqual({ handled: false, reason: 'amount_mismatch' });
    expect(claimSucceededPayment).not.toHaveBeenCalled();
  });

  it('ignore un paiement d’un autre prestataire', async () => {
    useDbTables(dbAdmin.from, {
      payments: fakeChain({ data: { ...PAYMENT, provider: 'pawapay' }, error: null }),
    });

    const result = await processCinetpayNotify({ cpm_trans_id: PAYMENT.reference });

    expect(result).toEqual({ handled: false, reason: 'provider_mismatch' });
  });

  it('ne traite pas une vérification API non concluante', async () => {
    useDbTables(dbAdmin.from, {
      payments: fakeChain({ data: PAYMENT, error: null }),
    });
    mockCheckPayment({ code: '627', message: 'Transaction inexistante' });

    const result = await processCinetpayNotify({ cpm_trans_id: PAYMENT.reference });

    expect(result).toEqual({ handled: false, reason: 'check_failed' });
    expect(claimSucceededPayment).not.toHaveBeenCalled();
  });
});
