import { Router, Request, Response } from 'express';
import { pool } from '../db/pool';
import { requireAdminAuth } from '../middleware/requireAdminAuth';
import { requirePermission } from '../middleware/adminPermissions';
import { z } from 'zod';
import { sendPushNotification } from '../utils/pushNotifications';
import { verificationReviewSchema } from '../validations/gerant';

const router = Router();

// Validation schemas
const driverIdParamsSchema = z.object({
  id: z.string().min(1),
});

const approveRejectSchema = z.object({
  status: z.enum(['approved', 'rejected']),
  rejectionReason: z.string().optional(),
});

/**
 * GET /api/admin/drivers/pending
 * Récupère la liste des chauffeurs en attente de validation
 */
router.get('/pending', requireAdminAuth, requirePermission('drivers'), async (req: Request, res: Response) => {
  try {
    const result = await pool.query(
      `SELECT 
        d.id, d.first_name, d.last_name, d.email, d.phone_number, d.created_at,
        COUNT(vd.id) as total_documents,
        SUM(CASE WHEN vd.status = 'approved' THEN 1 ELSE 0 END) as approved_documents,
        SUM(CASE WHEN vd.status = 'rejected' THEN 1 ELSE 0 END) as rejected_documents
      FROM drivers d
      LEFT JOIN driver_verification_documents vd ON d.id = vd.driver_id
      WHERE d.status = 'pending_verification'
      GROUP BY d.id, d.first_name, d.last_name, d.email, d.phone_number, d.created_at
      ORDER BY d.created_at DESC`
    );

    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching pending drivers:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/admin/drivers/:id/documents
 * Récupère les documents de vérification d'un chauffeur
 */
router.get('/:id/documents', requireAdminAuth, requirePermission('drivers'), async (req: Request, res: Response) => {
  try {
    const { id } = driverIdParamsSchema.parse(req.params);

    // Vérifier que le chauffeur existe
    const driverResult = await pool.query('SELECT id, first_name, last_name FROM drivers WHERE id = $1', [id]);
    if (driverResult.rows.length === 0) {
      return res.status(404).json({ error: 'Chauffeur introuvable' });
    }

    // Récupérer les documents
    const documentsResult = await pool.query(
      `SELECT 
        id, type, file_path, status, rejection_reason, 
        reviewed_by, reviewed_at, created_at
      FROM driver_verification_documents 
      WHERE driver_id = $1 
      ORDER BY created_at ASC`,
      [id]
    );

    // Générer des URLs signées pour les documents
    const documentsWithUrls = documentsResult.rows.map(doc => ({
      ...doc,
      signedUrl: doc.file_path ? `/api/media/verification-docs/${id}/${doc.file_path.split('/').pop()}?signed=true` : null
    }));

    res.json({
      driver: driverResult.rows[0],
      documents: documentsWithUrls
    });
  } catch (error) {
    console.error('Error fetching driver documents:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * PATCH /api/admin/drivers/:id/approve
 * Approuve la vérification d'un chauffeur
 */
router.patch('/:id/approve', requireAdminAuth, requirePermission('drivers'), async (req: Request, res: Response) => {
  try {
    const { id } = driverIdParamsSchema.parse(req.params);

    // Vérifier que le chauffeur existe et est en attente
    const driverResult = await pool.query(
      'SELECT id, email, first_name, last_name FROM drivers WHERE id = $1 AND status = $2',
      [id, 'pending_verification']
    );
    
    if (driverResult.rows.length === 0) {
      return res.status(400).json({ error: 'Chauffeur introuvable ou déjà traité' });
    }

    const driver = driverResult.rows[0];

    // Vérifier que tous les documents sont approuvés
    const documentsResult = await pool.query(
      'SELECT COUNT(*) as total, SUM(CASE WHEN status = \'approved\' THEN 1 ELSE 0 END) as approved FROM driver_verification_documents WHERE driver_id = $1',
      [id]
    );

    const { total, approved } = documentsResult.rows[0];
    if (total > 0 && approved !== total) {
      return res.status(400).json({ 
        error: 'Tous les documents doivent être approuvés avant de valider le chauffeur',
        pendingDocuments: total - approved
      });
    }

    // Mettre à jour le statut du chauffeur
    const updateResult = await pool.query(
      'UPDATE drivers SET status = $1, updated_at = $2 WHERE id = $3 RETURNING *',
      ['verified', new Date().toISOString(), id]
    );

    // Mettre à jour les documents avec l'admin qui a validé
    await pool.query(
      `UPDATE driver_verification_documents
       SET status = 'approved', rejection_reason = NULL, reviewed_by = $1, reviewed_at = $2
       WHERE driver_id = $3`,
      [req.admin?.adminId, new Date().toISOString(), id]
    );

    // Envoyer une notification push au chauffeur
    try {
      await sendPushNotification(
        driver.email,
        {
          title: 'Vérification approuvée',
          body: 'Félicitations ! Votre compte de chauffeur a été approuvé. Vous pouvez maintenant vous connecter et commencer à accepter des missions.',
          data: { type: 'driver_verified' }
        }
      );
    } catch (notificationError) {
      console.error('Failed to send notification:', notificationError);
    }

    res.json({
      message: 'Chauffeur validé avec succès',
      driver: updateResult.rows[0]
    });
  } catch (error) {
    console.error('Error approving driver:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * PATCH /api/admin/drivers/:id/documents/:docId/review
 * Rejette ou approuve un document de vérification donné d'un chauffeur.
 * C'est l'étape d'individualisation du contrôle : chaque document est
 * arbitré séparément (face_photo / driver_license), puis l'apparition du
 * chauffeur en file est décidée par les endpoints approve/reject ci-dessus.
 */
router.patch(
  '/drivers/:id/documents/:docId/review',
  requireAdminAuth,
  requirePermission('drivers'),
  async (req: Request, res: Response) => {
    try {
      const { id } = driverIdParamsSchema.parse(req.params);
      const docId = req.params.docId;

      const parsedBody = verificationReviewSchema.safeParse(req.body);
      if (!parsedBody.success) {
        return res.status(400).json({ error: 'Données invalides', details: parsedBody.error.flatten() });
      }
      const { status, rejection_reason: rejectionReason } = parsedBody.data;

      const result = await pool.query(
        `UPDATE driver_verification_documents
         SET status = $1, rejection_reason = $2, reviewed_by = $3, reviewed_at = $4
         WHERE driver_id = $5 AND id = $6
         RETURNING id, driver_id, type, file_path, status, rejection_reason, reviewed_by, reviewed_at, created_at`,
        [status, rejectionReason ?? null, req.admin?.adminId ?? null, new Date().toISOString(), id, docId]
      );

      const document = result.rows[0];
      if (!document) {
        return res.status(404).json({ error: 'Document introuvable' });
      }

      res.json(document);
    } catch (error) {
      console.error('Error reviewing driver document:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  },
);

/**
 * PATCH /api/admin/drivers/:id/reject
 * Rejette la vérification d'un chauffeur
 */
router.patch('/:id/reject', requireAdminAuth, requirePermission('drivers'), async (req: Request, res: Response) => {
  try {
    const { id } = driverIdParamsSchema.parse(req.params);
    const { status, rejectionReason } = approveRejectSchema.parse(req.body);

    if (status === 'rejected' && !rejectionReason) {
      return res.status(400).json({ error: 'Une raison de rejet est requise' });
    }

    // Vérifier que le chauffeur existe et est en attente
    const driverResult = await pool.query(
      'SELECT id, email, first_name, last_name FROM drivers WHERE id = $1 AND status = $2',
      [id, 'pending_verification']
    );
    
    if (driverResult.rows.length === 0) {
      return res.status(400).json({ error: 'Chauffeur introuvable ou déjà traité' });
    }

    const driver = driverResult.rows[0];

    // Mettre à jour le statut du chauffeur
    const updateResult = await pool.query(
      'UPDATE drivers SET status = $1, updated_at = $2 WHERE id = $3 RETURNING *',
      ['suspended', new Date().toISOString(), id]
    );

    // Mettre à jour les documents avec le motif de rejet
    await pool.query(
      `UPDATE driver_verification_documents 
      SET status = 'rejected', rejection_reason = $1, reviewed_by = $2, reviewed_at = $3 
      WHERE driver_id = $4`,
      [rejectionReason, req.admin?.adminId, new Date().toISOString(), id]
    );

    // Envoyer une notification push au chauffeur
    try {
      await sendPushNotification(
        driver.email,
        {
          title: 'Vérification rejetée',
          body: `Votre demande de vérification a été rejetée. Raison : ${rejectionReason}. Veuillez soumettre de nouveaux documents.`,
          data: { type: 'driver_rejected' }
        }
      );
    } catch (notificationError) {
      console.error('Failed to send notification:', notificationError);
    }

    res.json({
      message: 'Chauffeur rejeté avec succès',
      driver: updateResult.rows[0]
    });
  } catch (error) {
    console.error('Error rejecting driver:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * PATCH /api/admin/drivers/:id/suspend
 * Suspend un chauffeur
 */
router.patch('/:id/suspend', requireAdminAuth, requirePermission('drivers'), async (req: Request, res: Response) => {
  try {
    const { id } = driverIdParamsSchema.parse(req.params);

    // Vérifier que le chauffeur existe et n'est pas déjà suspendu
    const driverResult = await pool.query(
      'SELECT id, email, first_name, last_name, status FROM drivers WHERE id = $1',
      [id]
    );
    
    if (driverResult.rows.length === 0) {
      return res.status(404).json({ error: 'Chauffeur introuvable' });
    }

    const driver = driverResult.rows[0];

    if (driver.status === 'suspended') {
      return res.status(400).json({ error: 'Le chauffeur est déjà suspendu' });
    }

    // Mettre à jour le statut du chauffeur
    const updateResult = await pool.query(
      'UPDATE drivers SET status = $1, updated_at = $2 WHERE id = $3 RETURNING *',
      ['suspended', new Date().toISOString(), id]
    );

    res.json({
      message: 'Chauffeur suspendu avec succès',
      driver: updateResult.rows[0]
    });
  } catch (error) {
    console.error('Error suspending driver:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * PATCH /api/admin/drivers/:id/reactivate
 * Réactive un chauffeur suspendu
 */
router.patch('/:id/reactivate', requireAdminAuth, requirePermission('drivers'), async (req: Request, res: Response) => {
  try {
    const { id } = driverIdParamsSchema.parse(req.params);

    // Vérifier que le chauffeur existe et est suspendu
    const driverResult = await pool.query(
      'SELECT id, email, first_name, last_name, status FROM drivers WHERE id = $1',
      [id]
    );
    
    if (driverResult.rows.length === 0) {
      return res.status(404).json({ error: 'Chauffeur introuvable' });
    }

    const driver = driverResult.rows[0];

    if (driver.status !== 'suspended') {
      return res.status(400).json({ error: 'Le chauffeur n\'est pas suspendu' });
    }

    // Mettre à jour le statut du chauffeur
    const updateResult = await pool.query(
      'UPDATE drivers SET status = $1, updated_at = $2 WHERE id = $3 RETURNING *',
      ['verified', new Date().toISOString(), id]
    );

    res.json({
      message: 'Chauffeur réactivé avec succès',
      driver: updateResult.rows[0]
    });
  } catch (error) {
    console.error('Error reactivating driver:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;