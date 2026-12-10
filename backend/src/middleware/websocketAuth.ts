import { Request } from 'express';
import { verify, decode as decodeJwt } from 'jsonwebtoken';

interface AuthenticatedWebSocket extends WebSocket {
  userId?: string;
  userType?: 'client' | 'driver';
  missionId?: string;
}

export const authenticateWebSocket = (req: Request, ws: AuthenticatedWebSocket, next: () => void) => {
  try {
    // Extract token from query parameters or headers
    const token = req.url?.includes('token=') 
      ? new URL(req.url, `http://${req.headers.host}`).searchParams.get('token') 
      : req.headers.authorization?.replace('Bearer ', '');
    
    if (!token) {
      ws.close(1008, 'Authentication token required');
      return;
    }
    
    // Verify the token : chauffeur et admin utilisent des secrets JWT distincts.
    const decodedToken = decodeJwt(token) as Record<string, any> | null;
    const isDriverToken = decodedToken?.role === 'driver' || decodedToken?.role === 'driver_registration';
    const secret = isDriverToken
      ? process.env.DRIVER_JWT_SECRET
      : process.env.ADMIN_JWT_SECRET;
    if (!secret) {
      ws.close(1008, 'Server authentication misconfigured');
      return;
    }
    const decoded = verify(token, secret) as any;
    
    // Store user info on the WebSocket connection
    ws.userId = decoded.id;
    ws.userType = decoded.role === 'client' ? 'client' : decoded.role === 'driver' ? 'driver' : undefined;
    
    // Reject tokens without a user id (malformed)
    if (!ws.userId) {
      ws.close(1008, 'Invalid authentication token');
      return;
    }
    
    // Extract missionId from query if present
    if (req.url?.includes('missionId=')) {
      ws.missionId = new URL(req.url, `http://${req.headers.host}`).searchParams.get('missionId') || undefined;
    }
    
    next();
  } catch (error) {
    console.error('WebSocket authentication error:', error);
    ws.close(1008, 'Invalid authentication token');
  }
};

export { AuthenticatedWebSocket };
