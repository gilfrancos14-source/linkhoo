import { Router, Request, Response } from 'express';
import { pool } from '../db/pool';
import { requireAdminAuth } from '../middleware/requireAdminAuth';
import { requirePermission } from '../middleware/adminPermissions';
import { z } from 'zod';
import { sendPushNotification } from '../utils/pushNotifications';
import { verificationReviewSchema } from '../validations/gerant';
import {
  DRIVER_DOCUMENT_LABELS,
  isDriverDocumentType,
  shouldSuspendDriverForDocumentRejection,
  signedDocumentUrl,
} from '../services/driverVerification';

const router = Router();

// Validation schemas
const driverIdParamsSchema = z.object({
  id: z.string().min(1),
});

const approveRejectSchema = z.object({
  status: z.enum(['approved', 'rejected']),
  rejectionReason: z.string().optional(),
});

function documentLabel(type: string): string {
  return isDriverDocumentType(type) ? DRIVER_DOCUMENT_LABELS[type] : type;
}

/** Notifie le chauffeur (push best-effort) après arbitrage d'un document. */
async function notifyDriverDocumentReviewed(
  driverEmail: string,
  type: string,
  status: 'approved' | 'rejected',
  rejectionReason?: string | null,
): Promise<void> {
  try {
    const label = documentLabel(type);
    const title = status === 'approved' ? 'Document validé' : 'Document rejeté';
    const body =
      status === 'approved'
        ? `${label} a été validé par notre équipe.`
        : `${label} a été rejeté${rejectionReason ? ` : ${rejectionReason}` : ''}. Remplacez-le depuis vos documents.`;
    await sendPushNotification(driverEmail, {
      title,
      body,
      data: {
        type: 'driver_document_reviewed',
        documentType: type,
        status,
      },
    });
  } catch (notificationError) {
    console.error('Failed to send document review notification:', notificationError);
  }
}

/**
 * GET /api/admin/drivers/pending
 * Récupère la liste des chauffeurs en attente de validation
 */
router.get('/pending', requireAdminAuth, requirePermission('drivers'), async (req: Request, res: Response) => {
  try {
    const result = await pool.query(
      `SELECT 
        d.id, d.first_name, d.last_name, d.email, d.phone_number, d.address,
        d.status, d.suspension_source, d.created_at, d.updated_at,
        COUNT(vd.id) as total_documents,
        SUM(CASE WHEN vd.status = 'approved' THEN 1 ELSE 0 END) as approved_documents,
        SUM(CASE WHEN vd.status = 'rejected' THEN 1 ELSE 0 END) as rejected_documents
      FROM drivers d
      LEFT JOIN driver_verification_documents vd ON d.id = vd.driver_id
      WHERE d.status = 'pending_verification'
      GROUP BY d.id, d.first_name, d.last_name, d.email, d.phone_number, d.address,
               d.status, d.suspension_source, d.created_at, d.updated_at
      ORDER BY d.created_at DESC`
    );

    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching pending drivers:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/admin/drivers/documents/pending
 * File globale des documents en attente, indépendante du statut du chauffeur
 * (couvre aussi les remplacements par des chauffeurs déjà actifs/vérifiés).
 */
router.get('/documents/pending', requireAdminAuth, requirePermission('drivers'), async (_req: Request, res: Response) => {
  try {
    const result = await pool.query(
      `SELECT
        vd.id, vd.driver_id, vd.type, vd.file_path, vd.status, vd.rejection_reason,
        vd.reviewed_by, vd.reviewed_at, vd.created_at,
        d.first_name AS driver_first_name,
        d.last_name AS driver_last_name,
        d.email AS driver_email,
        d.phone_number AS driver_phone_number,
        d.status AS driver_status,
        d.suspension_source AS driver_suspension_source
      FROM driver_verification_documents vd
      JOIN drivers d ON d.id = vd.driver_id
      WHERE vd.status = 'pending'
      ORDER BY vd.created_at ASC`,
    );

    res.json({
      documents: result.rows.map((doc) => ({
        ...doc,
        signedUrl: signedDocumentUrl(doc.file_path),
      })),
    });
  } catch (error) {
    console.error('Error fetching pending driver documents:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/admin/drivers/documents/pending/count
 * Compteur pour le badge de navigation admin.
 */
router.get('/documents/pending/count', requireAdminAuth, requirePermission('drivers'), async (_req: Request, res: Response) => {
  try {
    const result = await pool.query(
      `SELECT COUNT(*)::int AS count
       FROM driver_verification_documents
       WHERE status = 'pending'`,
    );
    res.json({ count: Number(result.rows[0]?.count ?? 0) });
  } catch (error) {
    console.error('Error counting pending driver documents:', error);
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
    const driverResult = await pool.query(
      `SELECT id, first_name, last_name, email, phone_number, address, status,
              suspension_source, created_at, updated_at
       FROM drivers WHERE id = $1`,
      [id],
    );
    if (driverResult.rows.length === 0) {
      return res.status(404).json({ error: 'Chauffeur introuvable' });
    }

    // Récupérer les documents
    const documentsResult = await pool.query(
      `SELECT 
        id, driver_id, type, file_path, status, rejection_reason, 
        reviewed_by, reviewed_at, created_at
      FROM driver_verification_documents 
      WHERE driver_id = $1 
      ORDER BY created_at ASC`,
      [id]
    );

    // Générer des URLs signées pour les documents
    const documentsWithUrls = documentsResult.rows.map(doc => ({
      ...doc,
      signedUrl: signedDocumentUrl(doc.file_path)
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
  const client = await pool.connect();
  let driverEmail = '';
  let approvedDriver: any = null;
  try {
    const { id } = driverIdParamsSchema.parse(req.params);
    await client.query('BEGIN');

    // Verrouille la ligne chauffeur : l'approbation et l'arbitrage des
    // documents restent atomiques face à un remplacement concurrent.
    const driverResult = await client.query(
      `SELECT id, email, first_name, last_name
       FROM drivers WHERE id = $1 AND status = 'pending_verification'
       FOR UPDATE`,
      [id],
    );
    if (driverResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Chauffeur introuvable ou déjà traité' });
    }
    const driver = driverResult.rows[0];
    driverEmail = driver.email;

    const documentsResult = await client.query(
      `SELECT COUNT(*)::int AS total,
              COALESCE(SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END), 0)::int AS approved
       FROM driver_verification_documents WHERE driver_id = $1`,
      [id],
    );
    const total = Number(documentsResult.rows[0]?.total ?? 0);
    const approved = Number(documentsResult.rows[0]?.approved ?? 0);
    if (total > 0 && approved !== total) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        error: 'Tous les documents doivent être approuvés avant de valider le chauffeur',
        pendingDocuments: total - approved,
      });
    }

    const updateResult = await client.query(
      `UPDATE drivers
       SET status = 'verified', suspension_source = NULL, updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [id],
    );
    approvedDriver = updateResult.rows[0];

    await client.query(
      `UPDATE driver_verification_documents
       SET status = 'approved', rejection_reason = NULL, reviewed_by = $1, reviewed_at = now()
       WHERE driver_id = $2`,
      [req.admin?.adminId ?? null, id],
    );

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    console.error('Error approving driver:', error);
    return res.status(500).json({ error: 'Internal server error' });
  } finally {
    client.release();
  }

  // Envoyer une notification push au chauffeur (best-effort, après commit)
  try {
    await sendPushNotification(driverEmail, {
      title: 'Vérification approuvée',
      body: 'Félicitations ! Votre compte de chauffeur a été approuvé. Vous pouvez maintenant vous connecter et commencer à accepter des missions.',
      data: { type: 'driver_verified' },
    });
  } catch (notificationError) {
    console.error('Failed to send notification:', notificationError);
  }

  return res.json({
    message: 'Chauffeur validé avec succès',
    driver: approvedDriver,
  });
});

/**
 * PATCH /api/admin/drivers/:id/documents/:docId/review
 * Rejette ou approuve un document de vérification donné d'un chauffeur.
 * C'est l'étape d'individualisation du contrôle : chaque document est
 * arbitré séparément (face_photo / driver_license), puis l'apparition du
 * chauffeur en file est décidée par les endpoints approve/reject ci-dessus.
 */
router.patch(
  '/:id/documents/:docId/review',
  requireAdminAuth,
  requirePermission('drivers'),
  async (req: Request, res: Response) => {
    const client = await pool.connect();
    let document: any = null;
    let driverEmail = '';
    let driverStatus = '';
    let reviewStatus: 'approved' | 'rejected' = 'approved';
    let rejectionReason: string | undefined;
    try {
      const { id } = driverIdParamsSchema.parse(req.params);
      const docId = req.params.docId;

      const parsedBody = verificationReviewSchema.safeParse(req.body);
      if (!parsedBody.success) {
        return res.status(400).json({ error: 'Données invalides', details: parsedBody.error.flatten() });
      }
      reviewStatus = parsedBody.data.status;
      rejectionReason = parsedBody.data.rejection_reason;

      if (reviewStatus === 'rejected' && !rejectionReason?.trim()) {
        return res.status(400).json({ error: 'Une raison de rejet est requise' });
      }

      await client.query('BEGIN');
      const contextResult = await client.query(
        `SELECT id, email, status, suspension_source
         FROM drivers WHERE id = $1 FOR UPDATE`,
        [id],
      );
      const context = contextResult.rows[0];
      if (!context) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Document introuvable' });
      }
      driverEmail = String(context.email);

      const result = await client.query(
        `UPDATE driver_verification_documents
         SET status = $1, rejection_reason = $2, reviewed_by = $3, reviewed_at = now()
         WHERE driver_id = $4 AND id = $5
         RETURNING id, driver_id, type, file_path, status, rejection_reason, reviewed_by, reviewed_at, created_at`,
        [reviewStatus, rejectionReason ?? null, req.admin?.adminId ?? null, id, docId],
      );
      document = result.rows[0];
      if (!document) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Document introuvable' });
      }

      driverStatus = String(context.status);
      // Un chauffeur vérifié/actif dont un document remplacé est rejeté est
      // suspendu pour motif documentaire : il repasse automatiquement en
      // vérification dès qu'il transmet un nouveau document.
      if (shouldSuspendDriverForDocumentRejection(driverStatus, reviewStatus)) {
        await client.query(
          `UPDATE drivers
           SET status = 'suspended', suspension_source = 'document_rejection', updated_at = now()
           WHERE id = $1`,
          [id],
        );
        driverStatus = 'suspended';
      }

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      console.error('Error reviewing driver document:', error);
      return res.status(500).json({ error: 'Internal server error' });
    } finally {
      client.release();
    }

    await notifyDriverDocumentReviewed(
      driverEmail,
      String(document.type),
      reviewStatus,
      rejectionReason ?? null,
    );

    return res.json({
      ...document,
      signedUrl: signedDocumentUrl(document.file_path),
      driverStatus,
    });
  },
);

/**
 * PATCH /api/admin/drivers/:id/reject
 * Rejette la vérification d'un chauffeur
 */
router.patch('/:id/reject', requireAdminAuth, requirePermission('drivers'), async (req: Request, res: Response) => {
  const client = await pool.connect();
  let driverEmail = '';
  let rejectedDriver: any = null;
  let rejectionReason: string | undefined;
  try {
    const { id } = driverIdParamsSchema.parse(req.params);
    const parsedBody = approveRejectSchema.safeParse(req.body);
    if (!parsedBody.success) {
      return res.status(400).json({ error: 'Données invalides', details: parsedBody.error.flatten() });
    }
    const parsed = parsedBody.data;
    rejectionReason = parsed.rejectionReason;

    if (parsed.status === 'rejected' && !rejectionReason) {
      return res.status(400).json({ error: 'Une raison de rejet est requise' });
    }

    await client.query('BEGIN');
    const driverResult = await client.query(
      `SELECT id, email, first_name, last_name
       FROM drivers WHERE id = $1 AND status = 'pending_verification'
       FOR UPDATE`,
      [id],
    );
    if (driverResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Chauffeur introuvable ou déjà traité' });
    }
    const driver = driverResult.rows[0];
    driverEmail = driver.email;

    const updateResult = await client.query(
      `UPDATE drivers
       SET status = 'suspended', suspension_source = 'document_rejection', updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [id],
    );
    rejectedDriver = updateResult.rows[0];

    await client.query(
      `UPDATE driver_verification_documents
       SET status = 'rejected', rejection_reason = $1, reviewed_by = $2, reviewed_at = now()
       WHERE driver_id = $3`,
      [rejectionReason, req.admin?.adminId ?? null, id],
    );

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    console.error('Error rejecting driver:', error);
    return res.status(500).json({ error: 'Internal server error' });
  } finally {
    client.release();
  }

  try {
    await sendPushNotification(driverEmail, {
      title: 'Vérification rejetée',
      body: `Votre demande de vérification a été rejetée. Raison : ${rejectionReason}. Veuillez soumettre de nouveaux documents.`,
      data: { type: 'driver_rejected' },
    });
  } catch (notificationError) {
    console.error('Failed to send notification:', notificationError);
  }

  return res.json({
    message: 'Chauffeur rejeté avec succès',
    driver: rejectedDriver,
  });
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

    // Mettre à jour le statut du chauffeur : suspension manuelle
    const updateResult = await pool.query(
      `UPDATE drivers
       SET status = 'suspended', suspension_source = 'admin', updated_at = now()
       WHERE id = $1 AND status <> 'suspended'
       RETURNING *`,
      [id]
    );
    if (updateResult.rows.length === 0) {
      return res.status(400).json({ error: 'Le chauffeur est déjà suspendu' });
    }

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
      `UPDATE drivers
       SET status = 'verified', suspension_source = NULL, updated_at = now()
       WHERE id = $1 AND status = 'suspended'
       RETURNING *`,
      [id],
    );
    if (updateResult.rows.length === 0) {
      return res.status(400).json({ error: 'Le chauffeur n\'est pas suspendu' });
    }

    res.json({
      message: 'Chauffeur réactivé avec succès',
      driver: updateResult.rows[0],
    });
  } catch (error) {
    console.error('Error reactivating driver:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;