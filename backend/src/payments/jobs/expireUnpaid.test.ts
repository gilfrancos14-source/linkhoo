import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dbAdmin } from '../../config/db';
import { fakeChain, useDbTables } from '../../testHelpers/supertestApp';
import { lookupProviderPayment } from '../service/providerStatus';
import { expireUnpaidBookings } from './expireUnpaid';

vi.mock('../../config/db', async () => {
  const helper = await import('../../testHelpers/supertestApp');
  return helper.createDbMock();
});

vi.mock('../service/providerStatus', () => ({ lookupProviderPayment: vi.fn() }));

const PAWAPAY_ENV: Record<string, string> = {
  PAWAPAY_API_KEY: 'pawapay_api_key_test',
  PAWAPAY_MERCHANT_ID: 'pawapay_merchant_test',
  PAWAPAY_ENV: 'sandbox',
};

const PAYMENT = {
  id: 'pay-1',
  reference: 'PAY-2026-ABC123',
  purpose: 'booking',
  amount: 150_000,
  currency: 'XOF',
  provider_payment_link_id: 'link_1',
  reservation_id: 'resa-1',
};

const RESERVATION = { id: 'resa-1', statut: 'en_attente', payment_status: 'pending' };

function setEnv(overrides: Record<string, string | undefined> = {}): void {
  for (const [key, value] of Object.entries({ ...PAWAPAY_ENV, ...overrides })) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  setEnv();
});

afterEach(() => {
  for (const key of Object.keys(PAWAPAY_ENV)) delete process.env[key];
});

describe('expireUnpaidBookings', () => {
  it('ne fait rien quand aucun paiement n’est expiré', async () => {
    useDbTables(dbAdmin.from, {
      payments: fakeChain({ data: [], error: null }),
    });

    const result = await expireUnpaidBookings();

    expect(result).toMatchObject({
      checked: 0,
      expired: 0,
      claimed: 0,
      cancelledReservations: 0,
      skipped: false,
    });
    expect(dbAdmin.from).toHaveBeenCalled();
  });

  it('expire le lien et annule la réservation restée non payée', async () => {
    const paymentUpdate = fakeChain({ data: [{ id: PAYMENT.id }], error: null });
    const liveCheck = fakeChain({ data: null, error: null });
    const reservationUpdate = fakeChain({ data: null, error: null });
    useDbTables(dbAdmin.from, {
      payments: [fakeChain({ data: [PAYMENT], error: null }), paymentUpdate, liveCheck],
      reservations: [
        fakeChain({ data: RESERVATION, error: null }),
        reservationUpdate,
      ],
    });
    vi.mocked(lookupProviderPayment).mockResolvedValue({
      payment: null,
      latestStatus: 'expired',
    });

    const result = await expireUnpaidBookings();

    expect(paymentUpdate.update).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'expired' }),
    );
    expect(reservationUpdate.update).toHaveBeenCalledWith(
      expect.objectContaining({ statut: 'annulee', payment_status: 'failed' }),
    );
    expect(result).toMatchObject({
      checked: 1,
      expired: 1,
      claimed: 0,
      cancelledReservations: 1,
      skipped: false,
    });
  });

  it('active le paiement au lieu de l’expirer si pawaPay le confirme', async () => {
    useDbTables(dbAdmin.from, {
      payments: fakeChain({ data: [PAYMENT], error: null }),
    });
    vi.mocked(lookupProviderPayment).mockResolvedValue({
      payment: { id: 'dep_pawapay', amount: 150_000, currency: 'XOF' },
      latestStatus: 'succeeded',
    });
    vi.mocked(dbAdmin.rpc).mockResolvedValue({ data: null, error: null } as never);

    const result = await expireUnpaidBookings();

    expect(dbAdmin.rpc).toHaveBeenCalledWith('payment_claim_booking', {
      p_reference: PAYMENT.reference,
      p_provider_payment_id: 'dep_pawapay',
      p_amount: 150_000,
      p_currency: 'XOF',
    });
    expect(result).toMatchObject({ checked: 1, expired: 0, claimed: 1, cancelledReservations: 0 });
  });

  it('ne libère pas les dates si un autre lien est encore valide', async () => {
    const paymentUpdate = fakeChain({ data: [{ id: PAYMENT.id }], error: null });
    const reservationUpdate = fakeChain({ data: null, error: null });
    useDbTables(dbAdmin.from, {
      payments: [
        fakeChain({ data: [PAYMENT], error: null }),
        paymentUpdate,
        fakeChain({ data: { id: 'pay-2' }, error: null }),
      ],
      reservations: [
        fakeChain({ data: RESERVATION, error: null }),
        reservationUpdate,
      ],
    });
    vi.mocked(lookupProviderPayment).mockResolvedValue({
      payment: null,
      latestStatus: 'pending',
    });

    const result = await expireUnpaidBookings();

    expect(paymentUpdate.update).toHaveBeenCalled();
    expect(reservationUpdate.update).not.toHaveBeenCalled();
    expect(result).toMatchObject({ checked: 1, expired: 1, cancelledReservations: 0 });
  });

  it('ne touche à rien quand pawaPay est injoignable', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const paymentUpdate = fakeChain({ data: null, error: null });
    useDbTables(dbAdmin.from, {
      payments: [fakeChain({ data: [PAYMENT], error: null }), paymentUpdate],
    });
    vi.mocked(lookupProviderPayment).mockRejectedValue(new Error('réseau'));

    const result = await expireUnpaidBookings();

    expect(paymentUpdate.update).not.toHaveBeenCalled();
    expect(result).toMatchObject({ checked: 1, expired: 0, cancelledReservations: 0 });
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('ne libère rien si le paiement a réussi entre la lecture et l’écriture', async () => {
    const paymentUpdate = fakeChain({ data: [], error: null });
    const reservationUpdate = fakeChain({ data: null, error: null });
    useDbTables(dbAdmin.from, {
      payments: [fakeChain({ data: [PAYMENT], error: null }), paymentUpdate],
      reservations: [
        fakeChain({ data: RESERVATION, error: null }),
        reservationUpdate,
      ],
    });
    vi.mocked(lookupProviderPayment).mockResolvedValue({
      payment: null,
      latestStatus: 'pending',
    });

    const result = await expireUnpaidBookings();

    expect(reservationUpdate.update).not.toHaveBeenCalled();
    expect(result).toMatchObject({ checked: 1, expired: 0, cancelledReservations: 0 });
  });

  it('ignore une réservation déjà payée entre-temps', async () => {
    const paymentUpdate = fakeChain({ data: [{ id: PAYMENT.id }], error: null });
    const reservationUpdate = fakeChain({ data: null, error: null });
    useDbTables(dbAdmin.from, {
      payments: [
        fakeChain({ data: [PAYMENT], error: null }),
        paymentUpdate,
        fakeChain({ data: null, error: null }),
      ],
      reservations: [
        fakeChain({
          data: { ...RESERVATION, payment_status: 'paid' },
          error: null,
        }),
        reservationUpdate,
      ],
    });
    vi.mocked(lookupProviderPayment).mockResolvedValue({
      payment: null,
      latestStatus: 'pending',
    });

    await expireUnpaidBookings();

    expect(paymentUpdate.update).toHaveBeenCalled();
    expect(reservationUpdate.update).not.toHaveBeenCalled();
  });
});
