import { Router } from 'express';
import type { Request, Response } from 'express';
import { body } from 'express-validator';
import { validateRequest } from '../../middleware/validateRequest';
import { logger } from '../../lib/logger';
import {
  DistanceConfigError,
  getGoogleMapsDistanceConfig,
  saveGoogleMapsDistanceConfig,
  testGoogleMapsDistanceConnection,
} from '../../config/distanceProvider';

const router = Router();

router.get('/google-maps', async (_req: Request, res: Response) => {
  try {
    const config = await getGoogleMapsDistanceConfig({ revealSecrets: false });
    res.json({
      success: true,
      data: config || {
        enabled: false,
        apiKey: '',
        browserApiKey: '',
        mobileApiKey: '',
        iosApiKey: '',
        timeoutMs: 8000,
      },
    });
  } catch (error) {
    if (error instanceof DistanceConfigError) {
      return res.status(error.status).json({ success: false, error: error.code, message: error.message });
    }
    logger.error('Erreur chargement config Google Maps distance:', error);
    res.status(500).json({ success: false, error: 'INTERNAL_ERROR', message: 'Erreur interne du serveur' });
  }
});

router.put(
  '/google-maps',
  [
    body('enabled').isBoolean().withMessage('enabled doit être un booléen'),
    body('apiKey').optional({ nullable: true }).isString().isLength({ max: 500 }),
    body('browserApiKey').optional({ nullable: true }).isString().isLength({ max: 500 }),
    body('mobileApiKey').optional({ nullable: true }).isString().isLength({ max: 500 }),
    body('iosApiKey').optional({ nullable: true }).isString().isLength({ max: 500 }),
    body('timeoutMs').optional().isInt({ min: 1000, max: 30000 }).toInt(),
  ],
  validateRequest,
  async (req: Request, res: Response) => {
    try {
      const existing = await getGoogleMapsDistanceConfig({ revealSecrets: true });
      const bodyApiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey : '';
      // Si le champ contient la valeur masquée (***) ou est vide, conserver la clé existante.
      const apiKey =
        bodyApiKey.trim() && !bodyApiKey.includes('***') ? bodyApiKey.trim() : existing?.apiKey || '';

      const browserApiKey =
        typeof req.body?.browserApiKey === 'string'
          ? req.body.browserApiKey.trim()
          : (existing?.browserApiKey || '');
      const mobileApiKey =
        typeof req.body?.mobileApiKey === 'string'
          ? req.body.mobileApiKey.trim()
          : (existing?.mobileApiKey || '');
      const iosApiKey =
        typeof req.body?.iosApiKey === 'string'
          ? req.body.iosApiKey.trim()
          : (existing?.iosApiKey || '');

      await saveGoogleMapsDistanceConfig({
        enabled: Boolean(req.body.enabled),
        apiKey,
        browserApiKey,
        mobileApiKey,
        iosApiKey,
        timeoutMs: req.body.timeoutMs ?? existing?.timeoutMs ?? 8000,
      });
      res.json({ success: true, message: 'Configuration Google Maps enregistrée.' });
    } catch (error) {
      if (error instanceof DistanceConfigError) {
        return res.status(error.status).json({ success: false, error: error.code, message: error.message });
      }
      logger.error('Erreur sauvegarde config Google Maps distance:', error);
      res.status(500).json({ success: false, error: 'INTERNAL_ERROR', message: 'Erreur interne du serveur' });
    }
  },
);

router.post('/google-maps/test', async (req: Request, res: Response) => {
  try {
    const result = await testGoogleMapsDistanceConnection(req.body || {});
    res.json({ success: true, data: result });
  } catch (error) {
    if (error instanceof DistanceConfigError) {
      return res.status(error.status).json({ success: false, error: error.code, message: error.message });
    }
    logger.error('Erreur test Google Maps distance:', error);
    res.status(500).json({ success: false, error: 'INTERNAL_ERROR', message: 'Erreur interne du serveur' });
  }
});

export default router;
