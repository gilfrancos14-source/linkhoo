import { Router } from 'express';
import type { Request, Response } from 'express';
import { resolveCinetpayConfig, CinetpayConfigError } from '../payments/cinetpay/config';
import { CinetpayApiError } from '../payments/cinetpay/client';
import { verifyCinetpayToken } from '../payments/cinetpay/signature';
import { processCinetpayNotify } from '../payments/cinetpay/webhooks';
import { logger } from '../lib/logger';

const router = Router();

/**
 * Ping GET : CinetPay vérifie que l'URL de notification répond 200 avant
 * d'envoyer les callbacks POST.
 */
router.get('/notify', (_req: Request, res: Response) => {
  res.status(200).json({ status: 'ok' });
});

router.post('/notify', async (req: Request, res: Response) => {
  let config;
  try {
    config = await resolveCinetpayConfig();
  } catch (error) {
    if (error instanceof CinetpayConfigError) {
      logger.warn('Webhook CinetPay : configuration indisponible', { code: error.code });
      return res.status(503).json({ error: 'Configuration indisponible' });
    }
    throw error;
  }

  const payload =
    req.body && typeof req.body === 'object' && !Array.isArray(req.body)
      ? (req.body as Record<string, unknown>)
      : {};

  // CinetPay signe chaque notification avec un header `x-token` = HMAC-SHA256
  // des champs ordonnés du payload. Sans vérification, n'importe qui pourrait
  // déclencher une confirmation (même si l'état est reconfirmé via l'API).
  if (!config.secretKey) {
    logger.warn('Webhook CinetPay : CINETPAY_SECRET_KEY manquant');
    return res.status(503).json({ error: 'Configuration indisponible' });
  }
  const token = req.get('x-token') ?? req.get('X-Token');
  if (!verifyCinetpayToken(payload, token, config.secretKey)) {
    logger.warn('Webhook CinetPay : signature x-token invalide', {
      reference: payload.cpm_trans_id,
    });
    return res.status(401).json({ error: 'Signature invalide' });
  }

  if (payload.cpm_site_id !== undefined && String(payload.cpm_site_id) !== config.siteId) {
    logger.warn('Webhook CinetPay : site_id incohérent', {
      received: payload.cpm_site_id,
    });
    return res.status(400).json({ error: 'Site inconnu' });
  }

  if (!config.applyEvents) {
    logger.info('Webhook CinetPay ignoré (mode observation)');
    return res.status(200).json({ status: 'ignored' });
  }

  try {
    const result = await processCinetpayNotify(payload);
    logger.info('Webhook CinetPay traité', result);
    return res.status(200).json({ status: 'processed', ...result });
  } catch (error) {
    logger.error('Webhook CinetPay : erreur technique', {
      error: error instanceof Error ? error.message : String(error),
    });
    if (error instanceof CinetpayConfigError) {
      return res.status(503).json({ error: 'Configuration indisponible' });
    }
    if (error instanceof CinetpayApiError) {
      // CinetPay rejouera la notification : on laisse l'état ouvert.
      return res.status(502).json({ error: 'Vérification prestataire indisponible' });
    }
    return res.status(500).json({ error: 'Traitement temporairement indisponible' });
  }
});

export default router;
