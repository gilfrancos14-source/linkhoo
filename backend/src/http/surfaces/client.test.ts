import request from 'supertest';
import { verifyToken } from '@clerk/backend';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clientSurface } from './client';
import { dbAdmin, dbPublic } from '../../config/db';
import { pool } from '../../db/pool';
import {
  buildTestApp,
  clerkBearer,
  defaultVerifyToken,
  fakeChain,
  useDbTables,
} from '../../testHelpers/supertestApp';

vi.mock('../../config/db', async () => {
  const helper = await import('../../testHelpers/supertestApp');
  return helper.createDbMock();
});

vi.mock('@clerk/backend', () => ({
  verifyToken: vi.fn(),
  createClerkClient: vi.fn(),
}));

vi.mock('../../db/pool', () => ({
  pool: { query: vi.fn() },
  getPool: vi.fn(),
  query: vi.fn(),
  closePool: vi.fn(),
  shutdownPool: vi.fn(),
}));

const app = buildTestApp('/api/client', clientSurface);
const queryMock = vi.mocked(pool.query);

const JEAN_AUTH = clerkBearer('user_jean');

function clientActorChain() {
  return fakeChain({ data: { id: 'client-1' }, error: null });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(verifyToken).mockImplementation(defaultVerifyToken);
  vi.mocked(dbAdmin.rpc).mockResolvedValue({ data: [], error: null } as never);
  vi.mocked(dbPublic.from).mockImplementation(
    () => fakeChain({ data: null, error: null }) as never,
  );
  useDbTables(dbAdmin.from, {});
});

describe('surface client — garde d’acteur', () => {
  it('401 sans jeton Clerk, sans requ�te DB', async () => {
    const res = await request(app).get('/api/client/profile');

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Token d'authentification manquant" });
    expect(dbAdmin.from).not.toHaveBeenCalled();
  });

  it('403 pour un jeton Clerk sans profil client (gérant)', async () => {
    useDbTables(dbAdmin.from, {
      clients: fakeChain({ data: null, error: null }),
      gerants: fakeChain({ data: { id: 'gerant-1' }, error: null }),
    });

    const res = await request(app)
      .get('/api/client/profile')
      .set('Authorization', JEAN_AUTH);

    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      error: 'Accès réservé aux comptes client',
      role: 'client',
    });
  });

  it('sert le profil du client authentifié (jamais un id du body)', async () => {
    useDbTables(dbAdmin.from, {
      clients: [
        clientActorChain(),
        fakeChain({
          data: { id: 'client-1', clerk_user_id: 'user_jean', nom: 'Kouassi' },
          error: null,
        }),
      ],
    });

    const res = await request(app)
      .get('/api/client/profile')
      .set('Authorization', JEAN_AUTH);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: 'client-1',
      clerk_user_id: 'user_jean',
      nom: 'Kouassi',
    });
  });
});

describe('surface client — réservations', () => {
  it('GET /reservations : vue complète (défaut) avec échéance calculée', async () => {
    useDbTables(dbAdmin.from, {
      clients: [
        clientActorChain(),
        fakeChain({ data: { email: 'jean@example.ci' }, error: null }),
      ],
      reservations: fakeChain({
        data: [
          {
            id: 'resa-1',
            room_title: 'Studio Cocody',
            date_debut: '2027-02-10',
            date_fin: '2027-02-12',
            montant: 50000,
            statut: 'confirmee',
          },
        ],
        error: null,
      }),
    });

    const res = await request(app)
      .get('/api/client/reservations')
      .set('Authorization', JEAN_AUTH);

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].id).toBe('resa-1');
    expect(typeof res.body[0].cancellation_deadline).toBe('string');
  });

  it('GET /reservations?view=summary projette sans colonnes internes', async () => {
    const reservations = fakeChain({ data: [], error: null });
    useDbTables(dbAdmin.from, {
      clients: [
        clientActorChain(),
        fakeChain({ data: { email: 'jean@example.ci' }, error: null }),
      ],
      reservations,
    });

    const res = await request(app)
      .get('/api/client/reservations?view=summary')
      .set('Authorization', JEAN_AUTH);

    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
    const selected = String(reservations.select.mock.calls[0]?.[0] ?? '');
    expect(selected).toContain('room_title');
    expect(selected).not.toContain('responded_at');
    expect(selected).not.toContain('room:rooms');
  });

  it('GET /reservations?view=inconnue → 400', async () => {
    useDbTables(dbAdmin.from, {
      clients: [clientActorChain()],
    });

    const res = await request(app)
      .get('/api/client/reservations?view=inconnue')
      .set('Authorization', JEAN_AUTH);

    expect(res.status).toBe(400);
  });

  it('GET /reservations/:id : la réservation d’un tiers est introuvable (404)', async () => {
    useDbTables(dbAdmin.from, {
      clients: [
        clientActorChain(),
        fakeChain({ data: { email: 'jean@example.ci' }, error: null }),
      ],
      reservations: [
        fakeChain({
          data: { id: 'resa-autre', client_email: 'autre@example.ci' },
          error: null,
        }),
      ],
    });

    const res = await request(app)
      .get('/api/client/reservations/resa-autre')
      .set('Authorization', JEAN_AUTH);

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Réservation introuvable' });
  });

  it('GET /reservations/:id : le client lit sa propre réservation', async () => {
    const ownReservation = {
      id: 'resa-1',
      client_name: 'Jean',
      client_email: 'jean@example.ci',
      room_id: 'room-1',
      room_title: 'Studio Cocody',
      statut: 'confirmee',
    };
    useDbTables(dbAdmin.from, {
      clients: [
        clientActorChain(),
        fakeChain({ data: { email: 'jean@example.ci' }, error: null }),
      ],
      reservations: [fakeChain({ data: ownReservation, error: null })],
    });

    const res = await request(app)
      .get('/api/client/reservations/resa-1')
      .set('Authorization', JEAN_AUTH);

    expect(res.status).toBe(200);
    expect(res.body).toEqual(ownReservation);
  });

  it('POST /reservations refuse un corps invalide', async () => {
    useDbTables(dbAdmin.from, { clients: [clientActorChain()] });

    const res = await request(app)
      .post('/api/client/reservations')
      .set('Authorization', JEAN_AUTH)
      .send({ room_id: 'room-1' });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Données de réservation invalides' });
  });
});

describe('surface client — favorites, reviews, notifications', () => {
  it('GET /favorites résout le client depuis l’acteur, pas la query', async () => {
    const favorites = fakeChain({ data: [], error: null });
    useDbTables(dbAdmin.from, {
      clients: [
        clientActorChain(),
        fakeChain({ data: { id: 'client-1' }, error: null }),
      ],
      client_favorites: favorites,
    });

    const res = await request(app)
      .get('/api/client/favorites?clientId=client-autre')
      .set('Authorization', JEAN_AUTH);

    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
    expect(favorites.eq).toHaveBeenCalledWith('client_id', 'client-1');
  });

  it('GET /reviews/mine ne retourne que les avis du client connecté', async () => {
    useDbTables(dbAdmin.from, {
      clients: [
        clientActorChain(),
        fakeChain({ data: { id: 'client-1' }, error: null }),
      ],
      reviews: fakeChain({ data: [{ id: 'rev-1', client_name: 'Jean' }], error: null }),
    });

    const res = await request(app)
      .get('/api/client/reviews/mine')
      .set('Authorization', JEAN_AUTH);

    expect(res.status).toBe(200);
    expect(res.body).toEqual([{ id: 'rev-1', client_name: 'Jean' }]);
  });

  it('GET /notifications refuse de lire les notifications d’un autre email', async () => {
    useDbTables(dbAdmin.from, {
      clients: [
        clientActorChain(),
        fakeChain({ data: { email: 'jean@example.ci' }, error: null }),
      ],
    });

    const res = await request(app)
      .get('/api/client/notifications?email=autre@example.ci')
      .set('Authorization', JEAN_AUTH);

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'Non autorisé' });
  });

  it('PATCH /notifications/:id/read : notification d’un tiers → 404', async () => {
    useDbTables(dbAdmin.from, {
      clients: [
        clientActorChain(),
        fakeChain({ data: { email: 'jean@example.ci' }, error: null }),
      ],
      client_notifications: fakeChain({
        data: { id: 'notif-autre', client_email: 'autre@example.ci' },
        error: null,
      }),
    });

    const res = await request(app)
      .patch('/api/client/notifications/notif-autre/read')
      .set('Authorization', JEAN_AUTH);

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Notification introuvable' });
  });
});

describe('surface client — messages', () => {
  it('GET /messages/conversations liste la boîte du client Clerk', async () => {
    useDbTables(dbAdmin.from, { clients: [clientActorChain()] });

    const res = await request(app)
      .get('/api/client/messages/conversations')
      .set('Authorization', JEAN_AUTH);

    expect(res.status).toBe(200);
    expect(dbAdmin.rpc).toHaveBeenCalledWith(
      'messages_inbox',
      expect.objectContaining({
        p_clerk_user_id: 'user_jean',
        p_side: 'client',
      }),
    );
  });

  it('GET /messages/unread expose le compteur du client', async () => {
    useDbTables(dbAdmin.from, { clients: [clientActorChain()] });
    vi.mocked(dbAdmin.rpc).mockResolvedValue({ data: 3, error: null } as never);

    const res = await request(app)
      .get('/api/client/messages/unread')
      .set('Authorization', JEAN_AUTH);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ count: 3 });
  });

  it('GET /messages/conversations/:id : conversation d’un tiers → 404', async () => {
    useDbTables(dbAdmin.from, {
      clients: [clientActorChain()],
      conversations: fakeChain({
        data: {
          id: 'conv-autre',
          room_id: 'room-1',
          client_id: 'user_autre',
          gerant_id: 'user_gerant',
          client_name: 'Autre',
          client_email: 'autre@example.ci',
          last_message_at: null,
          created_at: '2027-01-01T00:00:00.000Z',
        },
        error: null,
      }),
    });

    const res = await request(app)
      .get('/api/client/messages/conversations/conv-autre')
      .set('Authorization', JEAN_AUTH);

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Conversation introuvable' });
  });
});

describe('surface client — paiements', () => {
  const payment = {
    reference: 'PAY-ABCDEF123',
    purpose: 'reservation',
    status: 'paid',
    amount: 50000,
    currency: 'XOF',
    amount_xof: 50000,
    checkout_url: null,
    expires_at: null,
    paid_at: '2027-01-01T00:00:00.000Z',
    fulfilled_at: null,
    failure_code: null,
    payer_clerk_user_id: 'user_jean',
    gerant_clerk_user_id: 'user_gerant',
    created_at: '2027-01-01T00:00:00.000Z',
    updated_at: '2027-01-01T00:00:00.000Z',
  };

  it('GET /payments/:ref : un client ne voit jamais le paiement d’un tiers', async () => {
    useDbTables(dbAdmin.from, {
      clients: [clientActorChain()],
      payments: fakeChain({
        data: { ...payment, payer_clerk_user_id: 'user_autre' },
        error: null,
      }),
    });

    const res = await request(app)
      .get('/api/client/payments/PAY-ABCDEF123')
      .set('Authorization', JEAN_AUTH);

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Paiement introuvable' });
  });

  it('GET /payments/:ref : le payeur obtient la vue publique sans identifiants internes', async () => {
    useDbTables(dbAdmin.from, {
      clients: [clientActorChain()],
      payments: fakeChain({ data: payment, error: null }),
    });

    const res = await request(app)
      .get('/api/client/payments/PAY-ABCDEF123')
      .set('Authorization', JEAN_AUTH);

    expect(res.status).toBe(200);
    expect(res.body.reference).toBe('PAY-ABCDEF123');
    expect(res.body).not.toHaveProperty('payer_clerk_user_id');
    expect(res.body).not.toHaveProperty('gerant_clerk_user_id');
  });
});

describe('surface client — taxi (IDOR et clientId ignoré)', () => {
  it('GET /taxi/missions ignore clientId et filtre sur l’acteur', async () => {
    useDbTables(dbAdmin.from, { clients: [clientActorChain()] });
    queryMock
      .mockResolvedValueOnce({
        rows: [{ id: 'client-1', email: 'jean@example.ci' }],
      } as never)
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'm-1',
            status: 'accepted',
            pickup_address: 'Plateau',
            destination_address: 'Cocody',
          },
        ],
      } as never);

    const res = await request(app)
      .get('/api/client/taxi/missions?clientId=client-autre')
      .set('Authorization', JEAN_AUTH);

    expect(res.status).toBe(200);
    expect(res.body.missions).toHaveLength(1);
    expect(queryMock).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('WHERE m.client_id = $1'),
      ['client-1', null],
    );
  });

  it('GET /taxi/vehicles n’exige plus clientId (validation supprimée)', async () => {
    useDbTables(dbAdmin.from, { clients: [clientActorChain()] });

    const res = await request(app)
      .get(
        '/api/client/taxi/vehicles?pickupTime=2027-01-10T10:00:00.000Z&pickupLocation=Plateau&destinationLocation=Cocody',
      )
      .set('Authorization', JEAN_AUTH);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PICKUP_COORDS_REQUIRED');
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('GET /taxi/missions/:id/summary : mission d’un autre client → 404', async () => {
    useDbTables(dbAdmin.from, { clients: [clientActorChain()] });
    queryMock.mockResolvedValueOnce({ rows: [] } as never);

    const res = await request(app)
      .get('/api/client/taxi/missions/mission-autre/summary')
      .set('Authorization', JEAN_AUTH);

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Mission introuvable' });
    expect(queryMock).toHaveBeenCalledWith(
      expect.stringContaining('c.clerk_user_id = $2'),
      ['mission-autre', 'user_jean'],
    );
  });

  it('GET /taxi/missions/:id/summary : mission du client → résumé', async () => {
    useDbTables(dbAdmin.from, { clients: [clientActorChain()] });
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          id: 'm-1',
          status: 'accepted',
          price: 12000,
          is_paid: true,
          price_finalized_at: '2027-01-01T00:00:00.000Z',
          payment_reference: null,
          market: 'CI',
          pickup_address: 'Plateau',
          destination_address: 'Cocody',
          approach_distance_m: 1000,
          trip_distance_m: 5000,
          total_distance_m: 6000,
          pricing_source: 'route',
          fare_breakdown: null,
          created_at: '2027-01-01T00:00:00.000Z',
          client_id: 'client-1',
          driver_id: 'driver-1',
          client_phone_number: null,
          profile_phone: null,
          driver_first_name: 'Koffi',
          driver_last_name: 'Yao',
          brand: 'Toyota',
          model: 'Corolla',
          license_plate: 'CI-123',
        },
      ],
    } as never);

    const res = await request(app)
      .get('/api/client/taxi/missions/m-1/summary')
      .set('Authorization', JEAN_AUTH);

    expect(res.status).toBe(200);
    expect(res.body.missionId).toBe('m-1');
    expect(res.body.isPaid).toBe(true);
    expect(res.body.driver).toEqual({ id: 'driver-1', name: 'Koffi Yao' });
  });

  it('POST /taxi/missions/:id/payment-session : mission d’un autre client → 404', async () => {
    useDbTables(dbAdmin.from, { clients: [clientActorChain()] });
    queryMock.mockResolvedValueOnce({ rows: [] } as never);

    const res = await request(app)
      .post('/api/client/taxi/missions/mission-autre/payment-session')
      .set('Authorization', JEAN_AUTH);

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Mission introuvable' });
  });
});

describe('surface client — suivi', () => {
  it('GET /tracking/:missionId : mission d’un tiers → 403', async () => {
    useDbTables(dbAdmin.from, { clients: [clientActorChain()] });
    queryMock.mockResolvedValueOnce({ rows: [] } as never);

    const res = await request(app)
      .get('/api/client/tracking/mission-autre')
      .set('Authorization', JEAN_AUTH);

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'Forbidden' });
  });

  it('GET /tracking/drivers/:id/location n’est pas capté par /tracking/:missionId', async () => {
    useDbTables(dbAdmin.from, { clients: [clientActorChain()] });
    queryMock
      .mockResolvedValueOnce({ rows: [{ id: 'm-1' }] } as never)
      .mockResolvedValueOnce({
        rows: [{ last_location: JSON.stringify({ lat: 5.3, lng: -4.0 }) }],
      } as never);

    const res = await request(app)
      .get('/api/client/tracking/drivers/driver-1/location')
      .set('Authorization', JEAN_AUTH);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ lat: 5.3, lng: -4.0 });
  });

  it('GET /tracking/drivers/:id/location : sans mission active → 403', async () => {
    useDbTables(dbAdmin.from, { clients: [clientActorChain()] });
    queryMock.mockResolvedValueOnce({ rows: [] } as never);

    const res = await request(app)
      .get('/api/client/tracking/drivers/driver-1/location')
      .set('Authorization', JEAN_AUTH);

    expect(res.status).toBe(403);
  });
});

describe('surface client — confidentialité', () => {
  it('GET /privacy/my-data répond pour l’acteur Clerk de la surface', async () => {
    useDbTables(dbAdmin.from, { clients: [clientActorChain()] });

    const res = await request(app)
      .get('/api/client/privacy/my-data')
      .set('Authorization', JEAN_AUTH);

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
  });

  it('GET /privacy/export scope l’export sur le Clerk de l’acteur', async () => {
    useDbTables(dbAdmin.from, { clients: [clientActorChain()] });

    const res = await request(app)
      .get('/api/client/privacy/export')
      .set('Authorization', JEAN_AUTH);

    expect(res.status).toBe(200);
    expect(res.body.userId).toBe('user_jean');
    expect(res.body.data).toEqual([]);
  });
});
