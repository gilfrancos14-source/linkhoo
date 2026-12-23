-- Migration : suivi persistant des e-mails de reçu de paiement.
--
-- Objectif : le reçu (PDF + lien signé) est envoyé après un webhook de
-- paiement réussi, mais l'envoi est « fire and forget ». Si le conteneur
-- redémarre ou si Resend est indisponible, le client ne reçoit jamais son
-- reçu. Cette table permet au job `receiptRetry` de reprendre les envois
-- non aboutis (pattern « transactional outbox »).
--
--   - `status`     : 'pending' (à envoyer / en cours de reprise) | 'sent' | 'failed'
--   - `attempts`   : nombre de tentatives d'envoi déjà effectuées ;
--   - `pdf_path`   : chemin relatif du PDF persisté (STORAGE_DIR/receipts/...)
--                    s'il a été généré ;
--   - `last_error` : dernier message d'erreur, pour diagnostic.
--
-- Index partiel : le job ne parcourt que les reçus pas encore envoyés.

CREATE TABLE IF NOT EXISTS public.receipts (
  reference TEXT PRIMARY KEY REFERENCES public.payments(reference) ON DELETE CASCADE,
  reservation_id TEXT NOT NULL REFERENCES public.reservations(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'failed')),
  pdf_path TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at TIMESTAMPTZ
);

-- Le job `receiptRetry` ne parcourt que les reçus encore « pending » ;
-- « failed » est terminal (intervention manuelle après MAX tentatives).
CREATE INDEX IF NOT EXISTS idx_receipts_retry
  ON public.receipts (created_at)
  WHERE status = 'pending';