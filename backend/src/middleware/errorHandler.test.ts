import type { NextFunction, Request, Response } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { errorHandler } from './errorHandler';
import { logger } from '../lib/logger';

interface HandlerResult {
  status: number;
  body: unknown;
  nextCalls: number;
}

function runErrorHandler(err: unknown): HandlerResult {
  let status = 0;
  let body: unknown;
  const res = {
    status: vi.fn((code: number) => { status = code; return res; }),
    json: vi.fn((payload: unknown) => { body = payload; return res; }),
  } as unknown as Response;
  const next = vi.fn();
  const req = { method: 'GET', originalUrl: '/test' } as unknown as Request;
  errorHandler(err, req, res, next as unknown as NextFunction);
  return { status, body, nextCalls: next.mock.calls.length };
}

describe('errorHandler', () => {
  let loggerSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    loggerSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    loggerSpy.mockRestore();
  });

  it('consigne l’erreur via logger.error', () => {
    runErrorHandler(new Error('boom'));
    expect(loggerSpy).toHaveBeenCalledWith('http_error', expect.objectContaining({ message: 'boom', status: 500 }));
  });

  it('consigne la valeur brute quand ce n’est pas une Error', () => {
    runErrorHandler({ code: 'EFAIL' });
    expect(loggerSpy).toHaveBeenCalledWith('http_error', expect.objectContaining({ message: '[object Object]', status: 500 }));
  });

  it('404 : renvoie le message de l’erreur', () => {
    const { status, body } = runErrorHandler(Object.assign(new Error('Ressource introuvable'), { status: 404 }));
    expect(status).toBe(404);
    expect(body).toEqual({ error: 'Ressource introuvable' });
  });

  it('400 : garde la limite basse des codes métier', () => {
    const { status, body } = runErrorHandler(Object.assign(new Error('Corps invalide'), { status: 400 }));
    expect(status).toBe(400);
    expect(body).toEqual({ error: 'Corps invalide' });
  });

  it('599 : garde la limite haute des codes métier', () => {
    expect(runErrorHandler(Object.assign(new Error('Peu courant'), { status: 599 })).status).toBe(599);
  });

  it('500 : masque le message derrière l’erreur interne', () => {
    const { status, body } = runErrorHandler(Object.assign(new Error('détail interne'), { status: 500 }));
    expect(status).toBe(500);
    expect(body).toEqual({ error: 'Erreur interne du serveur' });
  });

  it('utilise statusCode quand `status` est absent', () => {
    const { status, body } = runErrorHandler(Object.assign(new Error('Session expirée'), { statusCode: 401 }));
    expect(status).toBe(401);
    expect(body).toEqual({ error: 'Session expirée' });
  });

  it('préfère `status` (même invalide) à `statusCode`', () => {
    const { status, body } = runErrorHandler(Object.assign(new Error('redirigé'), { status: 300, statusCode: 403 }));
    expect(status).toBe(500);
    expect(body).toEqual({ error: 'Erreur interne du serveur' });
  });

  it('statut non numérique => 500', () => {
    const { status, body } = runErrorHandler(Object.assign(new Error('statut chaîne'), { status: '404' }));
    expect(status).toBe(500);
    expect(body).toEqual({ error: 'Erreur interne du serveur' });
  });

  it('erreur non Error avec statut valide => Requête invalide', () => {
    const { status, body } = runErrorHandler({ status: 400, message: 'privé' });
    expect(status).toBe(400);
    expect(body).toEqual({ error: 'Requête invalide' });
  });

  it('sans statut / null / undefined / string => 500 interne', () => {
    for (const err of [new Error('sans statut'), null, undefined, '']) {
      const { status, body } = runErrorHandler(err);
      expect(status).toBe(500);
      expect(body).toEqual({ error: 'Erreur interne du serveur' });
    }
  });

  it('inclut code + details pour les erreurs métier typées', () => {
    const { status, body } = runErrorHandler(Object.assign(new Error('Nope'), { status: 409, code: 'CONFLICT', details: { id: 1 } }));
    expect(status).toBe(409);
    expect(body).toEqual({ error: 'Nope', code: 'CONFLICT', details: { id: 1 } });
  });

  it('n’invoque jamais next', () => {
    expect(runErrorHandler(new Error('stop')).nextCalls).toBe(0);
  });
});
