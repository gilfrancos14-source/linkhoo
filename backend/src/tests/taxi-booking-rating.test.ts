import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { verifyToken } from '@clerk/backend';
import taxiBookingsRouter from '../routes/taxi-bookings';
import { pool } from '../db/pool';
import { sendNotification } from '../services/notifications';
import { buildTestApp, clerkBearer, defaultVerifyToken } from '../testHelpers/supertestApp';
import { requireClerkAuth } from '../middleware/clerkAuth';

vi.mock('../db/pool', () => ({
  pool: { query: vi.fn() },
  getPool: vi.fn(),
  query: vi.fn(),
  closePool: vi.fn(),
  shutdownPool: vi.fn(),
}));

vi.mock('../services/notifications', () => ({
  sendNotification: vi.fn(),
}));

vi.mock('@clerk/backend', () => ({
  verifyToken: vi.fn(),
  createClerkClient: vi.fn(),
}));

const app = buildTestApp('/api/taxi-bookings', taxiBookingsRouter, {
  middlewares: [requireClerkAuth],
});

const queryMock = vi.mocked(pool.query);

const MISSION_ID = 'm-1';
const DRIVER_ID = 'd-1';
const CLIENT_ID = 'c-1';

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(verifyToken).mockImplementation(defaultVerifyToken);
  vi.mocked(sendNotification).mockResolvedValue(undefined);

  queryMock.mockImplementation(async (text: string) => {
    if (text.includes('FROM clients WHERE clerk_user_id')) {
      return { rows: [{ id: CLIENT_ID, email: 'jean@example.ci', nom: 'Kouassi', prenom: 'Jean' }], rowCount: 1 };
    }
    if (text.includes('FROM missions WHERE id = $1')) {
      return {
        rows: [
          { id: MISSION_ID, status: 'completed', client_id: CLIENT_ID, driver_id: DRIVER_ID },
        ],
        rowCount: 1,
      };
    }
    if (text.includes('FROM driver_ratings WHERE mission_id')) {
      return { rows: [], rowCount: 0 };
    }
    if (text.includes('INSERT INTO driver_ratings')) {
      return {
        rows: [
          { id: 'r-1', mission_id: MISSION_ID, driver_id: DRIVER_ID, client_id: CLIENT_ID, note: 5, commentaire: '', created_at: new Date().toISOString() },
        ],
        rowCount: 1,
      };
    }
    if (text.includes('FROM drivers WHERE id = $1')) {
      return { rows: [{ device_token: 'tok-1' }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
});

describe('POST /api/taxi-bookings/missions/:missionId/rating', () => {
  it('400 sans note', async () => {
    const res = await request(app)
      .post(`/api/taxi-bookings/missions/${MISSION_ID}/rating`)
      .set('Authorization', clerkBearer('user_1'))
      .send({});

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Données de notation invalides');
  });

  it('400 avec une note hors bornes', async () => {
    const res = await request(app)
      .post(`/api/taxi-bookings/missions/${MISSION_ID}/rating`)
      .set('Authorization', clerkBearer('user_1'))
      .send({ note: 6 });

    expect(res.status).toBe(400);
  });

  it('401 sans token', async () => {
    const res = await request(app)
      .post(`/api/taxi-bookings/missions/${MISSION_ID}/rating`)
      .send({ note: 5 });

    expect(res.status).toBe(401);
    expect(res.body.error).toContain('Token');
  });

  it('404 si la mission est introuvable', async () => {
    queryMock.mockImplementation(async (text: string) => {
      if (text.includes('FROM clients WHERE clerk_user_id')) {
        return { rows: [{ id: CLIENT_ID, email: 'jean@example.ci', nom: 'Kouassi', prenom: 'Jean' }], rowCount: 1 };
      }
      if (text.includes('FROM missions WHERE id = $1')) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    });

    const res = await request(app)
      .post(`/api/taxi-bookings/missions/inconnu/rating`)
      .set('Authorization', clerkBearer('user_1'))
      .send({ note: 5 });

    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Mission introuvable');
  });

  it('400 si la mission n\'est pas terminée', async () => {
    queryMock.mockImplementation(async (text: string) => {
      if (text.includes('FROM clients WHERE clerk_user_id')) {
        return { rows: [{ id: CLIENT_ID, email: 'jean@example.ci', nom: 'Kouassi', prenom: 'Jean' }], rowCount: 1 };
      }
      if (text.includes('FROM missions WHERE id = $1')) {
        return { rows: [{ id: MISSION_ID, status: 'accepted', client_id: CLIENT_ID, driver_id: DRIVER_ID }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const res = await request(app)
      .post(`/api/taxi-bookings/missions/${MISSION_ID}/rating`)
      .set('Authorization', clerkBearer('user_1'))
      .send({ note: 5 });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Seule une mission terminée peut être notée');
  });

  it('403 si la mission ne lui appartient pas', async () => {
    queryMock.mockImplementation(async (text: string) => {
      if (text.includes('FROM clients WHERE clerk_user_id')) {
        return { rows: [{ id: CLIENT_ID, email: 'jean@example.ci', nom: 'Kouassi', prenom: 'Jean' }], rowCount: 1 };
      }
      if (text.includes('FROM missions WHERE id = $1')) {
        return { rows: [{ id: MISSION_ID, status: 'completed', client_id: 'c-autre', driver_id: DRIVER_ID }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const res = await request(app)
      .post(`/api/taxi-bookings/missions/${MISSION_ID}/rating`)
      .set('Authorization', clerkBearer('user_1'))
      .send({ note: 5 });

    expect(res.status).toBe(403);
    expect(res.body.error).toBe('Cette mission ne vous appartient pas');
  });

  it('409 si le client a déjà noté ce chauffeur', async () => {
    queryMock.mockImplementation(async (text: string) => {
      if (text.includes('FROM clients WHERE clerk_user_id')) {
        return { rows: [{ id: CLIENT_ID, email: 'jean@example.ci', nom: 'Kouassi', prenom: 'Jean' }], rowCount: 1 };
      }
      if (text.includes('FROM missions WHERE id = $1')) {
        return { rows: [{ id: MISSION_ID, status: 'completed', client_id: CLIENT_ID, driver_id: DRIVER_ID }], rowCount: 1 };
      }
      if (text.includes('FROM driver_ratings WHERE mission_id')) {
        return { rows: [{ id: 'r-existing' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const res = await request(app)
      .post(`/api/taxi-bookings/missions/${MISSION_ID}/rating`)
      .set('Authorization', clerkBearer('user_1'))
      .send({ note: 5 });

    expect(res.status).toBe(409);
    expect(res.body.error).toBe('Vous avez déjà noté ce chauffeur pour cette mission');
  });

  it('201 et notif chauffeur à la création', async () => {
    const res = await request(app)
      .post(`/api/taxi-bookings/missions/${MISSION_ID}/rating`)
      .set('Authorization', clerkBearer('user_1'))
      .send({ note: 5, commentaire: 'Très gentil' });

    expect(res.status).toBe(201);
    expect(res.body.rating).toBeDefined();
    expect(res.body.rating.note).toBe(5);
    expect(sendNotification).toHaveBeenCalled();
  });
});
