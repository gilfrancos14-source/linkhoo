import { Router, Request, Response } from 'express';
import { authenticateClerk } from '../middleware/authMiddleware';
import type { AuthRequest } from '../middleware/authMiddleware';
import { detectAndStorePII, dataSubjectRights } from '../utils/PIIDataManager';
import piiDataManager from '../utils/PIIDataManager';
import { checkPermission } from '../utils/AccessControl';

const router = Router();
/** Surface client (`/api/client/privacy`) : acteur déjà résolu par la surface. */
export const clientRouter = Router();

// Appliquer l'authentification (alias historique uniquement : la surface
// client est déjà gardée par `requireActor('client')`).
router.use(authenticateClerk);

/**
 * Utilisateur Clerk courant. Sur les alias historiques, `authenticateClerk`
 * pose `req.user` et `req.auth` ; sur la surface, `req.actor` vient du guard
 * d'acteur.
 */
function viewerUserId(req: AuthRequest): string | undefined {
  return req.actor?.clerkUserId ?? req.user?.id ?? req.auth?.userId;
}

// Route pour stocker des données PII
const storePii = (req: Request, res: Response) => {
  try {
    const detectedPII = (req as any).detectedPII;

    if (!detectedPII) {
      res.status(400).json({ error: 'No PII data detected' });
      return;
    }

    res.json({
      message: 'PII data stored successfully',
      data: detectedPII
    });
  } catch (error) {
    console.error('Error storing PII data:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

// Route pour récupérer les données PII de l'utilisateur
const listMyPii = async (req: AuthRequest, res: Response) => {
  try {
    const userId = viewerUserId(req);
    if (!userId) { res.status(401).json({ error: 'Authentication required' }); return; }
    res.json(await piiDataManager.listForUser(userId));
  } catch (error) {
    console.error('Error retrieving PII data:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

// Route pour anonymiser les données PII
const anonymizePii = async (req: AuthRequest, res: Response) => {
  try {
    const { piiIds } = req.body;
    const userId = viewerUserId(req);

    if (!userId || !piiIds || !Array.isArray(piiIds)) {
      res.status(400).json({ error: 'Invalid PII IDs' });
      return;
    }

    const anonymizedData = [];
    for (const id of piiIds.filter((v): v is string => typeof v === 'string')) {
      const result = await piiDataManager.anonymizePII(id, userId);
      anonymizedData.push({ id, status: result ? 'anonymized' : 'not_found', anonymizedAt: new Date() });
    }

    res.json({ message: 'PII data anonymized successfully', data: anonymizedData });
  } catch (error) {
    console.error('Error anonymizing PII data:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

// Route pour supprimer les données PII
const deletePii = async (req: AuthRequest, res: Response) => {
  try {
    const { piiIds } = req.body;
    const userId = viewerUserId(req);

    if (!userId || !piiIds || !Array.isArray(piiIds)) {
      res.status(400).json({ error: 'Invalid PII IDs' });
      return;
    }

    const deletedData = [];
    for (const id of piiIds.filter((v): v is string => typeof v === 'string')) {
      const ok = await piiDataManager.deletePII(id, userId);
      deletedData.push({ id, status: ok ? 'deleted' : 'not_found', deletedAt: new Date() });
    }

    res.json({ message: 'PII data deleted successfully', data: deletedData });
  } catch (error) {
    console.error('Error deleting PII data:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

// Route pour configurer les préférences de confidentialité
const updatePrivacyPreferences = async (req: AuthRequest, res: Response) => {
  try {
    const userId = viewerUserId(req);
    if (!userId) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    await piiDataManager.setPrivacyPreferences(userId, req.body);
    res.json({
      message: 'Privacy preferences updated successfully',
      preferences: await piiDataManager.getPrivacyPreferences(userId),
    });
  } catch (error) {
    console.error('Error updating privacy preferences:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

// Route pour obtenir les préférences de confidentialité
const getPrivacyPreferences = async (req: AuthRequest, res: Response) => {
  try {
    const userId = viewerUserId(req);
    if (!userId) { res.status(401).json({ error: 'Authentication required' }); return; }
    const preferences = await piiDataManager.getPrivacyPreferences(userId);
    res.json(preferences ?? { dataRetention: 365, anonymization: true, consentGiven: false, deletionRequests: [], consentDate: null });
  } catch (error) {
    console.error('Error retrieving privacy preferences:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

// Route pour exporter les données PII
const exportPii = async (req: AuthRequest, res: Response) => {
  try {
    const userId = viewerUserId(req);
    if (!userId) { res.status(401).json({ error: 'Authentication required' }); return; }
    res.json({ userId, data: await piiDataManager.listForUser(userId), exportedAt: new Date() });
  } catch (error) {
    console.error('Error exporting PII data:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

// Alias historiques
router.post('/store', detectAndStorePII, checkPermission('pii:store'), storePii);
router.get('/my-data', checkPermission('pii:read'), listMyPii);
router.post('/anonymize', checkPermission('pii:anonymize'), anonymizePii);
router.delete('/delete', checkPermission('pii:delete'), deletePii);
router.post(
  '/data-subject-rights/:action',
  dataSubjectRights
  // `dataSubjectRights` écrit lui-même la réponse (200/4xx) et n'appelle
  // jamais `next()` : aucun handler final n'est nécessaire ici.
);
router.put('/privacy-preferences', checkPermission('pii:update'), updatePrivacyPreferences);
router.get('/privacy-preferences', checkPermission('pii:read'), getPrivacyPreferences);
router.get('/export', checkPermission('pii:export'), exportPii);

// Surface client (`/api/client/privacy/*`)
clientRouter.post('/store', detectAndStorePII, checkPermission('pii:store'), storePii);
clientRouter.get('/my-data', checkPermission('pii:read'), listMyPii);
clientRouter.post('/anonymize', checkPermission('pii:anonymize'), anonymizePii);
clientRouter.delete('/delete', checkPermission('pii:delete'), deletePii);
clientRouter.post(
  '/data-subject-rights/:action',
  dataSubjectRights
);
clientRouter.put('/privacy-preferences', checkPermission('pii:update'), updatePrivacyPreferences);
clientRouter.get('/privacy-preferences', checkPermission('pii:read'), getPrivacyPreferences);
clientRouter.get('/export', checkPermission('pii:export'), exportPii);

export default router;
