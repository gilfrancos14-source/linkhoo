import { Request, Response, NextFunction } from 'express';

export interface WebSocketRequest extends Request {
  ws?: any;
}

/**
 * Middleware to upgrade HTTP connection to WebSocket
 * This should be used before other routes that handle WebSocket connections
 */
export const websocketUpgrade = (req: WebSocketRequest, res: Response, next: NextFunction) => {
  // Check if this is a WebSocket upgrade request
  if (req.headers['upgrade']?.toLowerCase() === 'websocket') {
    // Store the WebSocket upgrade function for later use
    req.ws = (response: Response) => {
      // This would be implemented based on your WebSocket library
      // For example, with ws library:
      // const WebSocket = require('ws');
      // const wss = new WebSocket.Server({ server: req.app });
      // wss.handleUpgrade(req, socket, head, (ws) => {
      //   wss.emit('connection', ws, req);
      // });
      
      // For now, just return a 501 Not Implemented
      res.status(501).json({ error: 'WebSocket upgrade not implemented' });
    };
  }
  
  next();
};

/**
 * Middleware to check if WebSocket upgrade is available
 */
export const checkWebSocketSupport = (req: Request, res: Response, next: NextFunction) => {
  if (req.headers['upgrade']?.toLowerCase() === 'websocket') {
    // Check if WebSocket is supported
    if (!req.app.get('websocketServer')) {
      return res.status(503).json({ error: 'WebSocket service not available' });
    }
  }
  
  next();
};