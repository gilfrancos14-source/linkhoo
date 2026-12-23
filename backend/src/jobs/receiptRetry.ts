/**
 * Retente l'envoi des reçus de paiement dont l'e-mail a échoué.
 *
 * Les lignes `receipts` en statut `pending` (échec réseau/Resend, redémarrage
 * conteneur, etc.) sont rejouées avec un backoff exponentiel. Les lignes
 * `failed` sont terminales (max tentatives ou donnée invalide).
 */
import { dbAdmin } from '../config/db';
import { logger } from '../lib/logger';
import { getReceiptMaxAttempts, sendPaymentReceiptEmail } from '../services/receipt';

interface PendingReceiptRow {
  reference: string;
  attempts: number;
  updated_at: string | null;
}

function backoffMs(attempts: number): number {
  // attempts = nombre d'échecs déjà enregistrés. 0 => éligible tout de suite.
  if (attempts <= 0) return 0;
  const baseMs = 60 * 1000; // 1 min
  const maxMs = 6 * 60 * 60 * 1000; // 6 h
  return Math.min(maxMs, baseMs * Math.pow(2, attempts - 1));
}

function isDue(row: PendingReceiptRow, nowMs: number): boolean {
  const attempts = Number(row.attempts ?? 0);
  if (attempts <= 0) return true;
  const updatedAt = row.updated_at ? new Date(row.updated_at).getTime() : NaN;
  if (!Number.isFinite(updatedAt)) return true;
  return nowMs - updatedAt >= backoffMs(attempts);
}

export async function retryPendingReceipts(): Promise<void> {
  if (!process.env.RESEND_API_KEY) return;

  const maxAttempts = getReceiptMaxAttempts();
  const { data, error } = await dbAdmin
    .from('receipts')
    .select('reference, attempts, updated_at')
    .eq('status', 'pending')
    .lt('attempts', maxAttempts)
    .order('created_at', { ascending: true })
    .limit(50);

  if (error) {
    logger.error('[receiptRetry] Lecture des reçus en attente impossible', { error: error.message });
    return;
  }

  const rows = ((data as PendingReceiptRow[] | null) ?? []).filter((row) => isDue(row, Date.now()));
  if (rows.length === 0) return;

  logger.info('[receiptRetry] Reprise des reçus en attente', { count: rows.length });

  for (const row of rows) {
    try {
      await sendPaymentReceiptEmail(String(row.reference));
    } catch (err) {
      // sendPaymentReceiptEmail gère déjà le marquage d'échec ; ce garde-fou évite
      // qu'une erreur inattendue stoppe le lot.
      logger.warn('[receiptRetry] Échec inattendu sur un reçu', {
        reference: row.reference,
        error: err instanceof Error ? err.message : err,
      });
    }
  }
}
