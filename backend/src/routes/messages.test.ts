import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import messagesRouter from './messages';
import { buildTestApp } from '../testHelpers/supertestApp';
import { createToken } from '../utils/jwt';

const env = vi.hoisted(() => {
  process.env.ADMIN_JWT_SECRET = 'driver-chat-test-secret';
  process.env.DRIVER_JWT_SECRET = 'driver-chat-test-secret';
  return {};
});
void env;

const { mockPoolQuery, mockSendNotification, mockClerkVerify } = vi.hoisted(() => ({
  mockPoolQuery: vi.fn(),
  mockSendNotification: vi.fn().mockResolvedValue(undefined),
  mockClerkVerify: vi.fn(),
}));

vi.mock('../db/pool', () => ({
  pool: { query: mockPoolQuery },
  getPool: () => ({ query: mockPoolQuery }),
}));
vi.mock('../services/notifications', () => ({ sendNotification: mockSendNotification }));
vi.mock('@clerk/backend', () => ({ verifyToken: mockClerkVerify }));

const app = buildTestApp('/api/messages', messagesRouter);
const driverToken = () => `Bearer ${createToken({ id: 'driver-1', role: 'driver' })}`;

describe('REST chat auth (driver side)', () => {
  beforeEach(() => {
    mockPoolQuery.mockReset();
    mockSendNotification.mockReset();
    mockClerkVerify.mockReset();
  });

  it('allows the assigned driver to read a mission conversation', async () => {
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ 1: 1 }] })
      .mockResolvedValueOnce({ rows: [{ id: 'm1', content: 'Bonjour', sender_type: 'client' }] });

    const res = await request(app)
      .get('/api/messages/mission/mission-1?userId=driver-1&userType=driver')
      .set('Authorization', driverToken());

    expect(res.status).toBe(200);
    expect(res.body.messages).toHaveLength(1);
  });

  it('rejects an unauthenticated read even with a driver userId', async () => {
    const res = await request(app)
      .get('/api/messages/mission/mission-1?userId=driver-1&userType=driver');
    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/authentication/i);
  });

  it('rejects a driver who does not belong to the mission', async () => {
    mockPoolQuery.mockResolvedValueOnce({ rows: [] });
    const res = await request(app)
      .get('/api/messages/mission/mission-1?userId=driver-2&userType=driver')
      .set('Authorization', `Bearer ${createToken({ id: 'driver-2', role: 'driver' })}`);
    expect(res.status).toBe(403);
  });

  it('prevents sending a message with a spoofed senderId', async () => {
    const res = await request(app)
      .post('/api/messages/mission/mission-1')
      .set('Authorization', driverToken())
      .send({ content: 'Salut', senderId: 'driver-2', senderType: 'driver' });
    expect(res.status).toBe(403);
    expect(mockPoolQuery).not.toHaveBeenCalled();
  });

  it('allows the real driver to send and marks messages as read', async () => {
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ 1: 1 }] }) // access
      .mockResolvedValueOnce({ rows: [{ other_user_id: 'client-1', device_token: 'device' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'm1', content: 'Salut', sender_type: 'driver', created_at: new Date().toISOString() }] });
    const sent = await request(app)
      .post('/api/messages/mission/mission-1')
      .set('Authorization', driverToken())
      .send({ content: 'Salut', senderId: 'driver-1', senderType: 'driver' });
    expect(sent.status).toBe(200);
    expect(sent.body.sentMessage.content).toBe('Salut');

    mockPoolQuery.mockReset();
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ 1: 1 }] })
      .mockResolvedValueOnce({ rows: [] });
    const read = await request(app)
      .patch('/api/messages/mission/mission-1/read')
      .set('Authorization', driverToken())
      .send({ userId: 'driver-1', userType: 'driver' });
    expect(read.status).toBe(200);
  });

  it('accepts a verified Clerk client identity', async () => {
    mockClerkVerify.mockResolvedValueOnce({ sub: 'clerk-client-1' });
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ id: 'client-1' }] }) // clerk -> client id
      .mockResolvedValueOnce({ rows: [{ 1: 1 }] })
      .mockResolvedValueOnce({ rows: [{ id: 'm1', content: 'Bonjour' }] });
    const res = await request(app)
      .get('/api/messages/mission/mission-1?userId=client-1&userType=client')
      .set('Authorization', 'Bearer client-token');
    expect(res.status).toBe(200);
  });
});
