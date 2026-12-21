import { Router } from 'express';
import type { Request, Response } from 'express';
import { body, param } from 'express-validator';
import { validateRequest } from '../../middleware/validateRequest';
import { 
  saveProviderConfig, 
  getProviderConfig, 
  testProviderConnection,
  listProviderConfigs,
  deleteProviderConfig,
  logProviderConfigAudit,
  listProviderConfigAudits,
} from '../../config/paymentProviders';
import { logger } from '../../lib/logger';
import { PaymentServiceError } from '../../payments/errors';

const router = Router();

/**
 * Lister tous les providers et leur statut
 */
router.get('/providers', async (_req: Request, res: Response) => {
  try {
    const configs = await listProviderConfigs();
    res.json({ success: true, data: configs });
  } catch (error) {
    if (error instanceof PaymentServiceError) {
      return res.status(error.status).json({ 
        success: false, 
        error: error.code, 
        message: error.message 
      });
    }
    logger.error('Erreur lors de la liste des providers:', error);
    res.status(500).json({ 
      success: false, 
      error: 'INTERNAL_ERROR', 
      message: 'Erreur interne du serveur' 
    });
  }
});

/**
 * Récupérer la configuration d'un provider
 */
router.get('/providers/:provider', 
  param('provider')
    .isIn(['cinetpay', 'pawapay'])
    .withMessage('Provider non supporté'),
  validateRequest,
  async (req: Request, res: Response) => {
    const { provider } = req.params;
    
    try {
      const config = await getProviderConfig(provider as 'cinetpay' | 'pawapay');
      if (!config) {
        return res.status(404).json({ 
          success: false, 
          error: 'CONFIG_NOT_FOUND', 
          message: `Configuration ${provider} non trouvée` 
        });
      }
      
      // Les secrets sont déjà masqués par getProviderConfig()
      res.json({ success: true, data: config });
    } catch (error) {
      if (error instanceof PaymentServiceError) {
        return res.status(error.status).json({ 
          success: false, 
          error: error.code, 
          message: error.message 
        });
      }
      logger.error(`Erreur lors de la récupération de la configuration ${provider}:`, error);
      res.status(500).json({ 
        success: false, 
        error: 'INTERNAL_ERROR', 
        message: 'Erreur interne du serveur' 
      });
    }
  }
);

/**
 * Sauvegarder la configuration d'un provider
 */
router.post('/providers/:provider',
  param('provider')
    .isIn(['cinetpay', 'pawapay'])
    .withMessage('Provider non supporté'),
  body('config')
    .isObject()
    .withMessage('La configuration doit être un objet'),
  validateRequest,
  async (req: Request, res: Response) => {
    const { provider } = req.params;
    const { config } = req.body;
    
    try {
      await saveProviderConfig(provider as 'cinetpay' | 'pawapay', config);
      await logProviderConfigAudit({ provider: provider as any, action: 'upsert', actorAdminId: (req as any).admin?.adminId, details: { keys: Object.keys((config || {}) as Record<string, unknown>) } });
      
      logger.info(`Configuration ${provider} sauvegardée avec succès`);
      
      res.json({ 
        success: true, 
        message: `Configuration ${provider} sauvegardée avec succès` 
      });
    } catch (error) {
      if (error instanceof PaymentServiceError) {
        return res.status(error.status).json({ 
          success: false, 
          error: error.code, 
          message: error.message 
        });
      }
      logger.error(`Erreur lors de la sauvegarde de la configuration ${provider}:`, error);
      res.status(500).json({ 
        success: false, 
        error: 'INTERNAL_ERROR', 
        message: 'Erreur interne du serveur' 
      });
    }
  }
);

/**
 * Tester la connexion d'un provider
 */
router.post('/providers/:provider/test',
  param('provider')
    .isIn(['cinetpay', 'pawapay'])
    .withMessage('Provider non supporté'),
  body('config')
    .isObject()
    .withMessage('La configuration doit être un objet'),
  validateRequest,
  async (req: Request, res: Response) => {
    const { provider } = req.params;
    const { config } = req.body;
    
    try {
      const result = await testProviderConnection(provider as 'cinetpay' | 'pawapay', config);
      await logProviderConfigAudit({ provider: provider as any, action: 'test', actorAdminId: (req as any).admin?.adminId, details: { success: result.success } });
      
      logger.info(`Test de connexion ${provider}: ${result.success ? 'réussi' : 'échoué'}`);
      
      res.json({ 
        success: true, 
        data: result 
      });
    } catch (error) {
      if (error instanceof PaymentServiceError) {
        return res.status(error.status).json({ 
          success: false, 
          error: error.code, 
          message: error.message 
        });
      }
      logger.error(`Erreur lors du test de connexion ${provider}:`, error);
      res.status(500).json({ 
        success: false, 
        error: 'INTERNAL_ERROR', 
        message: 'Erreur interne du serveur' 
      });
    }
  }
);

/**
 * Supprimer la configuration d'un provider
 */
router.delete('/providers/:provider',
  param('provider')
    .isIn(['cinetpay', 'pawapay'])
    .withMessage('Provider non supporté'),
  validateRequest,
  async (req: Request, res: Response) => {
    const { provider } = req.params;
    
    try {
      await deleteProviderConfig(provider as 'cinetpay' | 'pawapay');
      await logProviderConfigAudit({ provider: provider as any, action: 'delete', actorAdminId: (req as any).admin?.adminId });
      
      logger.info(`Configuration ${provider} supprimée avec succès`);
      
      res.json({ 
        success: true, 
        message: `Configuration ${provider} supprimée avec succès` 
      });
    } catch (error) {
      if (error instanceof PaymentServiceError) {
        return res.status(error.status).json({ 
          success: false, 
          error: error.code, 
          message: error.message 
        });
      }
      logger.error(`Erreur lors de la suppression de la configuration ${provider}:`, error);
      res.status(500).json({ 
        success: false, 
        error: 'INTERNAL_ERROR', 
        message: 'Erreur interne du serveur' 
      });
    }
  }
);

router.get('/providers-audits', async (req: Request, res: Response) => {
  try {
    const provider = typeof req.query.provider === 'string' ? req.query.provider : undefined;
    const audits = await listProviderConfigAudits(provider as any);
    res.json({ success: true, data: audits });
  } catch {
    res.status(500).json({ success: false, error: 'INTERNAL_ERROR', message: 'Erreur interne du serveur' });
  }
});

export default router;