import { Request, Response, NextFunction } from 'express';
import { logger } from '../lib/logger';

interface StatusError {
  status?: unknown;
  statusCode?: unknown;
  code?: unknown;
  details?: unknown;
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  const e = err as StatusError;
  const raw = typeof e?.status === 'number' ? e.status : e?.statusCode;
  const status = typeof raw === 'number' && raw >= 400 && raw < 600 ? raw : 500;
  const code = typeof e?.code === 'string' ? e.code : undefined;
  const message = status === 500 ? 'Erreur interne du serveur' : (err instanceof Error ? err.message : 'Requête invalide');

  logger.error('http_error', {
    method: req.method,
    path: req.originalUrl || req.url,
    status,
    code,
    message: err instanceof Error ? err.message : String(err),
  });

  const body: Record<string, unknown> = { error: message };
  if (code) body.code = code;
  if (status !== 500 && e?.details !== undefined) body.details = e.details;
  res.status(status).json(body);
}
