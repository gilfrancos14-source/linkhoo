import { Router } from 'express';
import type { Request, Response } from 'express';
import { body } from 'express-validator';
import { validateRequest } from '../../middleware/validateRequest';
import { logger } from '../../lib/logger';
import { getRoutingMetrics } from '../../services/routing/metrics';
import {
  DistanceConfigError,
  getGoogleMapsDistanceConfig,
  saveGoogleMapsDistanceConfig,
  testGoogleMapsDistanceConnection,
  getOpenRouteServiceConfig,
  saveOpenRouteServiceConfig,
  testOpenRouteServiceConnection,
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


router.get('/openrouteservice', async (_req: Request, res: Response) => {
  try {
    const config = await getOpenRouteServiceConfig({ revealSecrets: false });
    res.json({ success: true, data: config || { enabled: false, apiKey: '', timeoutMs: 8000, baseUrl: 'https://api.heigit.org/openrouteservice', mode: 'primary_africa' } });
  } catch (error) {
    if (error instanceof DistanceConfigError) return res.status(error.status).json({ success: false, error: error.code, message: error.message });
    logger.error('Erreur chargement config OpenRouteService:', error);
    res.status(500).json({ success: false, error: 'INTERNAL_ERROR', message: 'Erreur interne du serveur' });
  }
});

router.put('/openrouteservice',
  [body('enabled').isBoolean(), body('apiKey').optional({ nullable: true }).isString().isLength({ max: 500 }), body('timeoutMs').optional().isInt({ min: 1000, max: 30000 }).toInt(), body('baseUrl').optional({ nullable: true }).isString().isLength({ max: 500 }), body('mode').optional().isIn(['off','fallback','primary_africa'])],
  validateRequest,
  async (req: Request, res: Response) => {
    try {
      const existing = await getOpenRouteServiceConfig({ revealSecrets: true });
      const bodyApiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey : '';
      const apiKey = bodyApiKey.trim() && !bodyApiKey.includes('***') ? bodyApiKey.trim() : existing?.apiKey || '';
      await saveOpenRouteServiceConfig({
        enabled: Boolean(req.body.enabled),
        apiKey,
        timeoutMs: req.body.timeoutMs ?? existing?.timeoutMs ?? 8000,
        baseUrl: typeof req.body?.baseUrl === 'string' && req.body.baseUrl.trim() ? req.body.baseUrl.trim() : (existing?.baseUrl || 'https://api.heigit.org/openrouteservice'),
        mode: req.body.mode || existing?.mode || 'primary_africa',
      });
      res.json({ success: true, message: 'Configuration OpenRouteService enregistrée.' });
    } catch (error) {
      if (error instanceof DistanceConfigError) return res.status(error.status).json({ success: false, error: error.code, message: error.message });
      logger.error('Erreur sauvegarde config OpenRouteService:', error);
      res.status(500).json({ success: false, error: 'INTERNAL_ERROR', message: 'Erreur interne du serveur' });
    }
  },
);

router.post('/openrouteservice/test', async (req: Request, res: Response) => {
  try {
    const result = await testOpenRouteServiceConnection(req.body || {});
    res.json({ success: true, data: result });
  } catch (error) {
    if (error instanceof DistanceConfigError) return res.status(error.status).json({ success: false, error: error.code, message: error.message });
    logger.error('Erreur test OpenRouteService:', error);
    res.status(500).json({ success: false, error: 'INTERNAL_ERROR', message: 'Erreur interne du serveur' });
  }
});

router.get('/metrics', async (_req: Request, res: Response) => {
  try {
    res.json({ success: true, data: getRoutingMetrics() });
  } catch (error) {
    logger.error('Erreur chargement m?triques distance:', error);
    res.status(500).json({ success: false, error: 'INTERNAL_ERROR', message: 'Erreur interne du serveur' });
  }
});

export default router;
