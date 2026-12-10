import { describe, it, expect, beforeEach, vi } from 'vitest';
import { requireDriverAuth, requireDriverOrClerkAuth, requireChatActor, getDriverIdentity } from './driverAuth';
import { createToken } from '../utils/jwt';

vi.mock('@clerk/backend', () => ({ verifyToken: vi.fn().mockRejectedValue(new Error('invalid clerk token')) }));

function mockReq(opts: { token?: string; body?: any; query?: any } = {}): any {
  return {
    headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {},
    body: opts.body ?? {},
    query: opts.query ?? {},
  };
}
function mockRes() {
  const res: any = { statusCode: 200, body: null };
  res.status = (code: number) => { res.statusCode = code; return res; };
  res.json = (body: any) => { res.body = body; return res; };
  return res;
}

describe('driverAuth middleware', () => {
  beforeEach(() => { 
    process.env.ADMIN_JWT_SECRET = 'test-secret'; 
    process.env.DRIVER_JWT_SECRET = 'test-secret'; 
  });

  it('accepts a valid driver token and sets identity from the token only', () => {
    const req = mockReq({ token: createToken({ id: 'driver-1', role: 'driver' }) });
    const res = mockRes();
    const next = vi.fn();
    requireDriverAuth(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(getDriverIdentity(req)).toEqual({ id: 'driver-1', role: 'driver' });
  });

  it('rejects requests that only provide driverId in body/query (regression)', () => {
    const req = mockReq({ body: { driverId: 'victim-driver' }, query: { driverId: 'victim-driver' } });
    const res = mockRes();
    const next = vi.fn();
    requireDriverAuth(req, res, next);

    expect(res.statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
    expect(getDriverIdentity(req)).toBeNull();
  });

  it('rejects a non-driver role', () => {
    const req = mockReq({ token: createToken({ id: 'client-1', role: 'client' }) });
    const res = mockRes();
    const next = vi.fn();
    requireDriverAuth(req, res, next);
    expect(res.statusCode).toBe(403);
    expect(next).not.toHaveBeenCalled();
  });

  it('allows a driver on the tracking read route', async () => {
    const req = mockReq({ token: createToken({ id: 'driver-1', role: 'driver' }) });
    const res = mockRes();
    const next = vi.fn();
    await requireDriverOrClerkAuth(req, res, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(getDriverIdentity(req)?.id).toBe('driver-1');
  });

  it('chat actor must match the driver token identity', async () => {
    const okReq = mockReq({
      token: createToken({ id: 'driver-1', role: 'driver' }),
      body: { senderType: 'driver', senderId: 'driver-1' },
    });
    const next = vi.fn();
    await requireChatActor(okReq, mockRes(), next);
    expect(next).toHaveBeenCalledTimes(1);

    const spoofReq = mockReq({
      token: createToken({ id: 'driver-1', role: 'driver' }),
      body: { senderType: 'driver', senderId: 'driver-2' },
    });
    const spoofRes = mockRes();
    const next2 = vi.fn();
    await requireChatActor(spoofReq, spoofRes, next2);
    expect(spoofRes.statusCode).toBe(403);
    expect(next2).not.toHaveBeenCalled();
  });
});
