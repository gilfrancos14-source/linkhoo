import { Router } from 'express';
import type { Request, Response } from 'express';
import { getCinetpayConfig, CinetpayConfigError } from '../payments/cinetpay/config';
import { processCinetpayNotify } from '../payments/cinetpay/webhooks';
import { logger } from '../lib/logger';

const router = Router();

router.post('/notify', async (req: Request, res: Response) => {
  let config;
  try {
    config = getCinetpayConfig();
  } catch (error) {
    if (error instanceof CinetpayConfigError) {
      logger.warn('Webhook CinetPay : configuration indisponible', { code: (error as any).code });
      return res.status(503).json({ error: 'Configuration indisponible' });
    }
    throw error;
  }

  if (!config.applyEvents) {
    logger.info('Webhook CinetPay ignoré (mode observation)');
    return res.status(200).json({ status: 'ignored' });
  }

  try {
    const result = await processCinetpayNotify(req.body || {});
    logger.info('Webhook CinetPay traité', result);
    return res.status(200).json({ status: 'processed', ...result });
  } catch (error) {
    logger.error('Webhook CinetPay : erreur technique', { error: error instanceof Error ? error.message : String(error) });
    if (error instanceof CinetpayConfigError) return res.status(503).json({ error: 'Configuration indisponible' });
    return res.status(500).json({ error: 'Traitement temporairement indisponible' });
  }
});

export default router;
