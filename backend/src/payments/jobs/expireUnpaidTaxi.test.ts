import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dbAdmin } from '../../config/db';
import { fakeChain, useDbTables } from '../../testHelpers/supertestApp';
import { lookupProviderPayment } from '../service/providerStatus';
import { claimSucceededPayment } from '../service/applyEvent';
import { sendNotification } from '../../services/notifications';
import { notifyClient } from '../../services/clientNotifications';
import { expireUnpaidTaxiPayments } from './expireUnpaidTaxi';

vi.mock('../../config/db', async () => {
  const helper = await import('../../testHelpers/supertestApp');
  return helper.createDbMock();
});

vi.mock('../service/providerStatus', () => ({ lookupProviderPayment: vi.fn() }));

vi.mock('../service/applyEvent', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../service/applyEvent')>();
  return { ...actual, claimSucceededPayment: vi.fn() };
});

vi.mock('../../services/notifications', () => ({ sendNotification: vi.fn() }));
vi.mock('../../services/clientNotifications', () => ({ notifyClient: vi.fn() }));

const PAYMENT = {
  id: 'pay-taxi-1',
  reference: 'PAY-2026-TAXIEXPIRED',
  purpose: 'taxi',
  amount: 5_000,
  currency: 'XOF',
  mission_id: 'm-1',
  market: 'CI',
};

const MISSION = { client_id: 'client-1', status: 'accepted', is_paid: false };
const CLIENT = { device_token: 'tok-client', email: 'client@example.ci' };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(sendNotification).mockResolvedValue(undefined);
  vi.mocked(notifyClient).mockResolvedValue(true);
});

describe('expireUnpaidTaxiPayments (P0.3)', () => {
  it('expire un vieux lien taxi et notifie le client (push + cloche)', async () => {
    const paymentUpdate = fakeChain({ data: [{ id: PAYMENT.id }], error: null });
    const selectChain = fakeChain({ data: [PAYMENT], error: null });
    useDbTables(dbAdmin.from, {
      payments: [selectChain, paymentUpdate],
      missions: fakeChain({ data: MISSION, error: null }),
      clients: fakeChain({ data: CLIENT, error: null }),
    });
    vi.mocked(lookupProviderPayment).mockResolvedValue({
      payment: null,
      latestStatus: 'pending',
    });

    const result = await expireUnpaidTaxiPayments(new Date('2026-12-21T12:00:00.000Z'));

    expect(selectChain.eq).toHaveBeenCalledWith('purpose', 'taxi');
    expect(paymentUpdate.update).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'expired' }),
    );
    expect(sendNotification).toHaveBeenCalledWith(
      'tok-client',
      'Lien de paiement expiré',
      expect.stringContaining('Relancez le paiement'),
      { type: 'mission_payment_expired', missionId: 'm-1' },
    );
    expect(notifyClient).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'taxi-payment-expired-PAY-2026-TAXIEXPIRED',
        type: 'payment_failed',
        clientEmail: 'client@example.ci',
      }),
    );
    expect(result).toMatchObject({
      checked: 1,
      expired: 1,
      claimed: 0,
      notified: 1,
      skipped: false,
    });
  });

  it('réclame le paiement si le provider le confirme au lieu de l’expirer', async () => {
    useDbTables(dbAdmin.from, {
      payments: fakeChain({ data: [PAYMENT], error: null }),
    });
    vi.mocked(lookupProviderPayment).mockResolvedValue({
      payment: { id: 'dep_pawapay', amount: 5_000, currency: 'XOF' },
      latestStatus: 'succeeded',
    });
    vi.mocked(claimSucceededPayment).mockResolvedValue(undefined);

    const result = await expireUnpaidTaxiPayments();

    expect(claimSucceededPayment).toHaveBeenCalledWith({
      reference: PAYMENT.reference,
      purpose: 'taxi',
      providerPaymentId: 'dep_pawapay',
      amount: 5_000,
      currency: 'XOF',
    });
    expect(result).toMatchObject({
      checked: 1,
      expired: 0,
      claimed: 1,
      notified: 0,
    });
  });

  it('ne cible que les paiements taxi (pas les réservations)', async () => {
    const selectChain = fakeChain({ data: [], error: null });
    useDbTables(dbAdmin.from, { payments: selectChain });

    await expireUnpaidTaxiPayments();

    expect(selectChain.eq).toHaveBeenCalledWith('purpose', 'taxi');
    expect(dbAdmin.from).not.toHaveBeenCalledWith('reservations');
  });

  it('ne touche à rien quand le provider est injoignable', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const paymentUpdate = fakeChain({ data: [{ id: PAYMENT.id }], error: null });
    useDbTables(dbAdmin.from, {
      payments: [fakeChain({ data: [PAYMENT], error: null }), paymentUpdate],
    });
    vi.mocked(lookupProviderPayment).mockRejectedValue(new Error('réseau'));

    const result = await expireUnpaidTaxiPayments();

    expect(paymentUpdate.update).not.toHaveBeenCalled();
    expect(result).toMatchObject({ checked: 1, expired: 0, claimed: 0 });
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('ne notifie pas quand la mission a déjà été payée ou annulée', async () => {
    const paymentUpdate = fakeChain({ data: [{ id: PAYMENT.id }], error: null });
    useDbTables(dbAdmin.from, {
      payments: [fakeChain({ data: [PAYMENT], error: null }), paymentUpdate],
      missions: fakeChain({
        data: { ...MISSION, status: 'cancelled' },
        error: null,
      }),
    });
    vi.mocked(lookupProviderPayment).mockResolvedValue({
      payment: null,
      latestStatus: 'pending',
    });

    const result = await expireUnpaidTaxiPayments();

    expect(result).toMatchObject({ expired: 1, notified: 0 });
    expect(sendNotification).not.toHaveBeenCalled();
    expect(notifyClient).not.toHaveBeenCalled();
  });
});
