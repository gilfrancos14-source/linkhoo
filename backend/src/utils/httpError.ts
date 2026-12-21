import type { Response } from 'express';

export function sendHttpError(res: Response, error: any, fallbackMessage = 'Internal server error') {
  const status = typeof error?.status === 'number' && error.status >= 400 && error.status < 600 ? error.status : 500;
  const body: Record<string, unknown> = {
    error: status === 500 ? fallbackMessage : (error?.message || fallbackMessage),
  };
  if (typeof error?.code === 'string') body.code = error.code;
  if (status !== 500 && error?.details !== undefined) body.details = error.details;
  return res.status(status).json(body);
}
