import { Router, Request, Response, NextFunction } from 'express';
import { logger } from '../lib/logger';
import {
  ensureReceiptPdf,
  loadReceiptData,
  receiptFileName,
  renderReceiptHtml,
  verifyReceiptToken,
} from '../services/receipt';

const router = Router();

/**
 * GET /api/receipts/:token — reçu PDF signé, sans authentification Clerk.
 * Le jeton (JWT de 90 jours) est envoyé par e-mail au client après paiement.
 *
 * - ?format=html  : affiche la version HTML.
 * - sinon         : sert le PDF persisté si présent, sinon le génère,
 *                   le persiste, puis le sert. Repli HTML si Chromium échoue.
 */
router.get('/:token', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const token = String(req.params.token || '');
    const payload = verifyReceiptToken(token);
    if (!payload) {
      res.status(403).type('text/plain; charset=utf-8').send('Lien de reçu invalide ou expiré.');
      return;
    }

    const data = await loadReceiptData(payload.reference, payload.reservation_id);
    if (!data) {
      res.status(404).type('text/plain; charset=utf-8').send('Reçu introuvable.');
      return;
    }

    if (process.env.NODE_ENV === 'development') {
      logger.info('[receipt] Reçu servi', { reference: payload.reference });
    }

    res.set('Cache-Control', 'no-store, private');
    res.set('X-Content-Type-Options', 'nosniff');

    if (req.query.format === 'html') {
      res.status(200).type('html; charset=utf-8').send(renderReceiptHtml(data));
      return;
    }

    try {
      const pdf = await ensureReceiptPdf(data, { persistPath: true });
      const filename = receiptFileName(data);
      res.set('Content-Disposition', `inline; filename="${filename}"`);
      res.status(200).type('application/pdf').send(pdf.buffer);
    } catch (pdfError) {
      logger.warn('[receipt] Génération PDF impossible, repli HTML', {
        reference: payload.reference,
        error: pdfError instanceof Error ? pdfError.message : pdfError,
      });
      res.status(200).type('html; charset=utf-8').send(renderReceiptHtml(data));
    }
  } catch (err) {
    next(err);
  }
});

export default router;
