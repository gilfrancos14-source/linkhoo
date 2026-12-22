import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  upsert: vi.fn(),
  select: vi.fn(),
  maybeSingle: vi.fn(),
  publish: vi.fn(),
  sendEmail: vi.fn(),
}));

vi.mock('../config/db', () => ({
  dbAdmin: {
    from: vi.fn(() => ({
      upsert: mocks.upsert,
      select: mocks.select,
      maybeSingle: mocks.maybeSingle,
    })),
  },
}));

vi.mock('../utils/realtime', () => ({
  publishNotificationChanged: mocks.publish,
}));

vi.mock('./mailer', () => ({
  sendClientNotificationEmail: mocks.sendEmail,
}));

import {
  notifyClient,
  notifyClientNewMessage,
  notifyClientTaxiAccepted,
  notifyClientTaxiNoDriver,
  notifyClientTaxiReassigned,
} from './clientNotifications';

describe('notifications client', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.upsert.mockReturnThis();
    mocks.select.mockReturnThis();
    mocks.maybeSingle.mockResolvedValue({ data: { id: 'notif-1' }, error: null });
    mocks.sendEmail.mockResolvedValue(undefined);
  });

  it('insère la notification, publie le changement et envoie le mail', async () => {
    const created = await notifyClient({
      clientEmail: 'client@exemple.ci',
      type: 'reservation_confirmed',
      message: 'Votre réservation est confirmée.',
      roomId: 'room-1',
      roomTitle: 'Appartement Cocody',
    });

    expect(created).toBe(true);
    expect(mocks.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'reservation_confirmed',
        client_email: 'client@exemple.ci',
        room_id: 'room-1',
        room_title: 'Appartement Cocody',
      }),
      { onConflict: 'id', ignoreDuplicates: true },
    );
    expect(mocks.publish).toHaveBeenCalledWith('client');
    expect(mocks.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'client@exemple.ci' }),
    );
  });

  it('ne fait rien sans email client', async () => {
    expect(await notifyClient({ clientEmail: null, type: 'payment_failed', message: 'x' })).toBe(false);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('ignore un webhook rejoué (notification déjà présente)', async () => {
    mocks.maybeSingle.mockResolvedValue({ data: null, error: null });
    const created = await notifyClient({
      id: 'payment-PAY-123-succeeded',
      clientEmail: 'client@exemple.ci',
      type: 'payment_succeeded',
      message: 'Paiement confirmé.',
    });

    expect(created).toBe(false);
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('n’envoie pas de mail pour un nouveau message', async () => {
    await notifyClientNewMessage({
      clientEmail: 'client@exemple.ci',
      roomId: 'room-1',
      body: 'Bonjour, la chambre est disponible.',
    });

    expect(mocks.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'new_message' }),
      expect.anything(),
    );
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('notifie l’acceptation d’une course avec un identifiant déterministe', async () => {
    const created = await notifyClientTaxiAccepted({
      missionId: 'mission-42',
      clientEmail: 'client@exemple.ci',
      price: 47374,
      market: 'BJ',
      roomId: 'room-7',
      roomTitle: 'Villa Fidjrossè',
    });

    expect(created).toBe(true);
    expect(mocks.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'taxi-accepted-mission-42',
        type: 'taxi_accepted',
        client_email: 'client@exemple.ci',
        room_id: 'room-7',
        room_title: 'Villa Fidjrossè',
        message: expect.stringContaining(`${(47374).toLocaleString('fr-FR')} FCFA`),
      }),
      { onConflict: 'id', ignoreDuplicates: true },
    );
    expect(mocks.publish).toHaveBeenCalledWith('client');
    // Pas d'e-mail : on ne spamme pas le client pour une acceptation.
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('ignore l’acceptation sans e-mail client', async () => {
    expect(
      await notifyClientTaxiAccepted({ missionId: 'mission-43', clientEmail: null, price: 1000 }),
    ).toBe(false);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('notifie durablement le remplacement de chauffeur avec son libellé', async () => {
    const created = await notifyClientTaxiReassigned({
      missionId: 'mission-42',
      driverId: 'driver-9',
      clientEmail: 'client@exemple.ci',
      driverLabel: 'Awa Traoré — Toyota Corolla (AB-123-CD)',
      market: 'CI',
    });

    expect(created).toBe(true);
    expect(mocks.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'taxi-reassigned-mission-42-driver-9',
        type: 'taxi_reassigned',
        message: 'Votre chauffeur a décliné. Nouveau chauffeur : Awa Traoré — Toyota Corolla (AB-123-CD).',
      }),
      { onConflict: 'id', ignoreDuplicates: true },
    );
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('notifie durablement l’absence de remplaçant immédiat', async () => {
    const created = await notifyClientTaxiNoDriver({
      missionId: 'mission-42',
      fromDriverId: 'driver-1',
      clientEmail: 'client@exemple.ci',
      cancelled: true,
      market: 'CI',
    });

    expect(created).toBe(true);
    expect(mocks.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'taxi-no-driver-mission-42-driver-1',
        type: 'taxi_no_driver',
        message: 'Votre chauffeur a annulé. Nous recherchons un autre chauffeur disponible.',
      }),
      { onConflict: 'id', ignoreDuplicates: true },
    );
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });
});
