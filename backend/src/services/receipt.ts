/**
 * Reçu de paiement au format HTML (même gabarit que recu-reservation.html).
 *
 * Le reçu est servi sur une URL signée : le jeton prouve que le lien vient du
 * serveur et évite d'exposer les données de la réservation à n'importe qui.
 *
 * Fiabilité (outbox) :
 * - la ligne `receipts` suit l'état d'envoi (pending/sent/failed) ;
 * - le PDF est généré une fois puis persisté sous STORAGE_DIR/receipts/ ;
 * - en cas d'échec d'envoi, le job `receiptRetry` retente.
 */
import fs from 'node:fs';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import { dbAdmin } from '../config/db';
import { logger } from '../lib/logger';
import { escapeHtml, sendReceiptEmail } from './mailer';
import { htmlToPdfBuffer } from './pdf';

const TEMPLATE_PATH = path.join(process.cwd(), 'templates', 'recu-reservation.html');
const TOKEN_TTL = '90d';
const MAX_SEND_ATTEMPTS = 8;

let templateCache: string | null = null;

function getTemplate(): string {
  if (templateCache === null) {
    templateCache = fs.readFileSync(TEMPLATE_PATH, 'utf8');
  }
  return templateCache;
}

function storageRoot(): string {
  return path.resolve(process.env.STORAGE_DIR || path.join(process.cwd(), 'storage'));
}

function receiptsDir(): string {
  return path.join(storageRoot(), 'receipts');
}

function safeReference(reference: string): string {
  const safe = reference.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);
  return safe || 'receipt';
}

function receiptPdfAbsolutePath(reference: string): string {
  return path.join(receiptsDir(), `${safeReference(reference)}.pdf`);
}

function receiptPdfRelativePath(reference: string): string {
  return path.posix.join('receipts', `${safeReference(reference)}.pdf`);
}

async function ensureReceiptsDir(): Promise<void> {
  await fs.promises.mkdir(receiptsDir(), { recursive: true });
}

function secret(): string {
  const configured = process.env.PAYMENT_RETURN_SECRET || process.env.CLERK_SECRET_KEY;
  if (!configured && process.env.NODE_ENV === 'production') {
    throw new Error('PAYMENT_RETURN_SECRET ou CLERK_SECRET_KEY requis pour signer les reçus');
  }
  return configured || 'dev-receipt-secret';
}

interface ReceiptTokenPayload extends jwt.JwtPayload {
  reference: string;
  reservation_id: string;
}

export function createReceiptToken(reference: string, reservationId: string): string {
  return jwt.sign({ reference, reservation_id: reservationId }, secret(), {
    expiresIn: TOKEN_TTL,
  });
}

export function verifyReceiptToken(token: string): ReceiptTokenPayload | null {
  try {
    const payload = jwt.verify(token, secret()) as ReceiptTokenPayload;
    if (typeof payload.reference !== 'string' || typeof payload.reservation_id !== 'string') {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function receiptUrl(reference: string, reservationId: string): string {
  const base = (process.env.APP_PUBLIC_URL ?? '').replace(/\/+$/, '');
  const token = createReceiptToken(reference, reservationId);
  return `${base}/api/receipts/${token}`;
}

// ── Écriture des nombres en français (montant en toutes lettres) ──

const UNITS = [
  '', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf',
  'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize',
  'dix-sept', 'dix-huit', 'dix-neuf',
];
const TENS = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante', 'quatre-vingt'];

function underHundred(n: number): string {
  if (n < 20) return UNITS[n];
  const tens = Math.floor(n / 10);
  const units = n % 10;
  if (tens === 7) return `soixante-${UNITS[10 + units]}`;
  if (tens === 8 && units === 0) return 'quatre-vingts';
  if (tens === 8) return `quatre-vingt-${UNITS[units]}`;
  if (tens === 9) return `quatre-vingt-${UNITS[10 + units]}`;
  if (units === 1 && tens >= 2) return `${TENS[tens]} et un`;
  return units ? `${TENS[tens]}-${UNITS[units]}` : TENS[tens];
}

function underThousand(n: number): string {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  const prefix = hundreds === 0 ? '' : hundreds === 1 ? 'cent' : `${UNITS[hundreds]} cents`;
  if (!rest) return prefix;
  return prefix ? `${prefix} ${underHundred(rest)}` : underHundred(rest);
}

/** Convertit un entier positif en toutes lettres (jusqu'au milliard). */
export function numberToFrenchWords(value: number): string {
  const n = Math.abs(Math.trunc(value));
  if (n === 0) return 'zéro';
  if (n >= 1_000_000_000) return `${numberToFrenchWords(Math.floor(n / 1_000_000_000))} milliards ${numberToFrenchWords(n % 1_000_000_000)}`.trim();

  const parts: string[] = [];
  const millions = Math.floor(n / 1_000_000);
  const thousands = Math.floor((n % 1_000_000) / 1_000);
  const rest = n % 1_000;

  if (millions) parts.push(`${millions === 1 ? 'un million' : `${underThousand(millions)} millions`}`);
  if (thousands) parts.push(`${thousands === 1 ? 'mille' : `${underThousand(thousands)} mille`}`);
  if (rest) parts.push(underThousand(rest));
  return parts.join(' ');
}

// ── Données du reçu ──

export interface ReceiptData {
  readonly receiptNumber: string;
  readonly paymentReference: string;
  readonly clientName: string;
  readonly reservationId: string;
  readonly amount: string;
  readonly amountWords: string;
  readonly roomTitle: string;
  readonly market: string;
  readonly checkIn: string;
  readonly checkOut: string;
  readonly duration: string;
  readonly paymentMethod: string;
  readonly paid: string;
  readonly due: string;
  readonly totalPaid: string;
  readonly providerPaymentId: string;
  readonly hostName: string;
  readonly paidAtShort: string;
}

const nf = new Intl.NumberFormat('fr-FR');

function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const parsed = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00Z` : value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat('fr-FR', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  }).format(parsed);
}

const MARKET_LABELS: Record<string, string> = {
  CI: "Abidjan, Côte d'Ivoire (CI)", BJ: 'Cotonou, Bénin (BJ)',
  SN: 'Dakar, Sénégal (SN)', TG: 'Lomé, Togo (TG)', CM: 'Douala, Cameroun (CM)',
};

interface PaymentRow {
  reference: string;
  reservation_id: string | null;
  status: string;
  purpose: string;
  amount_xof: number | string | null;
  market: string | null;
  paid_at: string | null;
  provider_payment_id: string | null;
  provider: string | null;
}

interface ReservationRow {
  id: string;
  client_name: string | null;
  client_email: string | null;
  room_id: string | null;
  room_title: string | null;
  date_debut: string | null;
  date_fin: string | null;
  duree_nombre: number | null;
  duree_unite: string | null;
}

async function getPayment(reference: string): Promise<PaymentRow | null> {
  const { data, error } = await dbAdmin
    .from('payments')
    .select('reference, reservation_id, status, purpose, amount_xof, market, paid_at, provider_payment_id, provider')
    .eq('reference', reference)
    .maybeSingle();
  if (error) throw error;
  return (data as PaymentRow | null) ?? null;
}

async function getReservation(reservationId: string): Promise<ReservationRow | null> {
  const { data, error } = await dbAdmin
    .from('reservations')
    .select('id, client_name, client_email, room_id, room_title, date_debut, date_fin, duree_nombre, duree_unite')
    .eq('id', reservationId)
    .maybeSingle();
  if (error) throw error;
  return (data as ReservationRow | null) ?? null;
}

/** Charge et normalise les données d'un paiement de réservation réussi. */
export async function loadReceiptData(
  reference: string,
  reservationId: string,
): Promise<ReceiptData | null> {
  const [payment, reservation] = await Promise.all([
    getPayment(reference),
    getReservation(reservationId),
  ]);
  if (!payment || payment.purpose !== 'booking' || payment.reservation_id !== reservationId) return null;
  if (payment.status !== 'succeeded') return null;
  if (!reservation?.client_email) return null;

  let hostName = 'Hôte Linkehoo';
  if (reservation.room_id) {
    const { data: room } = await dbAdmin
      .from('rooms')
      .select('gerant_id')
      .eq('id', reservation.room_id)
      .maybeSingle();
    if (room?.gerant_id) {
      const { data: host } = await dbAdmin
        .from('gerants')
        .select('nom, prenom')
        .eq('clerk_user_id', room.gerant_id)
        .maybeSingle();
      const name = [host?.prenom, host?.nom].filter(Boolean).join(' ');
      if (name) hostName = name;
    }
  }

  const amountXof = Number(payment.amount_xof) || 0;
  const amount = nf.format(amountXof);
  const paidAt = payment.paid_at;
  const year = paidAt ? new Date(paidAt).getUTCFullYear() : new Date().getUTCFullYear();
  const durationUnit = reservation.duree_unite === 'mois' ? 'mois' : 'nuit';
  const count = Number(reservation.duree_nombre) || 0;

  return {
    receiptNumber: `RCP-${year}-${String(payment.reference).replace(/[^A-Z0-9]/g, '').slice(-6)}`,
    paymentReference: String(payment.reference),
    clientName: String(reservation.client_name || 'Client Linkehoo'),
    reservationId: String(reservation.id),
    amount: `${amount} FCFA`,
    amountWords: `${numberToFrenchWords(amountXof)} francs CFA`,
    roomTitle: String(reservation.room_title || 'Votre logement'),
    market: MARKET_LABELS[String(payment.market)] ?? String(payment.market ?? 'Linkehoo'),
    checkIn: formatDate(reservation.date_debut),
    checkOut: formatDate(reservation.date_fin),
    duration: count ? `${count} ${durationUnit}${count > 1 && durationUnit === 'nuit' ? 's' : ''}` : '—',
    paymentMethod: `Mobile Money · ${String(payment.provider || 'pawaPay')}`,
    paid: `${amount} FCFA`,
    due: '0 FCFA',
    totalPaid: `${amount} FCFA`,
    providerPaymentId: String(payment.provider_payment_id || '—'),
    hostName,
    paidAtShort: formatDate(paidAt),
  };
}

/** Remplace les valeurs du gabarit par les données réelles. */
export function renderReceiptHtml(data: ReceiptData): string {
  const values: Record<string, string> = {
    receipt_number: data.receiptNumber,
    payment_reference: data.paymentReference,
    client_name: data.clientName,
    reservation_id: data.reservationId,
    amount: data.amount,
    amount_words: data.amountWords,
    room_title: data.roomTitle,
    market: data.market,
    check_in: data.checkIn,
    check_out: data.checkOut,
    duration: data.duration,
    payment_method: data.paymentMethod,
    paid: data.paid,
    due: data.due,
    total_paid: data.totalPaid,
    provider_payment_id: data.providerPaymentId,
    host_name: data.hostName,
    paid_at_short: data.paidAtShort,
  };

  const template = getTemplate();
  return template.replace(
    /data-field="([a-z_]+)"([^>]*)>([^<]*)</g,
    (match, field: string, attrs: string, current: string) => {
      const value = values[field] ?? current;
      return `data-field="${field}"${attrs}>${escapeHtml(value)}<`;
    },
  );
}

export function receiptFileName(data: ReceiptData): string {
  const safe = data.receiptNumber.replace(/[^A-Za-z0-9_-]/g, '_');
  return `recu-linkehoo-${safe}.pdf`;
}

/** Génère le reçu au format PDF (même rendu visuel que le gabarit HTML). */
export async function renderReceiptPdf(data: ReceiptData): Promise<Buffer> {
  const html = renderReceiptHtml(data);
  return htmlToPdfBuffer(html);
}

// ── Persistance du PDF ──

interface ReceiptRow {
  reference: string;
  reservation_id: string;
  status: 'pending' | 'sent' | 'failed';
  pdf_path: string | null;
  attempts: number;
  last_error: string | null;
  updated_at: string;
}

async function getReceiptRow(reference: string): Promise<ReceiptRow | null> {
  const { data, error } = await dbAdmin
    .from('receipts')
    .select('reference, reservation_id, status, pdf_path, attempts, last_error, updated_at')
    .eq('reference', reference)
    .maybeSingle();
  if (error) throw error;
  return (data as ReceiptRow | null) ?? null;
}

async function ensureReceiptRow(reference: string, reservationId: string): Promise<ReceiptRow | null> {
  const now = new Date().toISOString();
  // Crée la ligne si absente, sans écraser une ligne existante (sent/pending/failed).
  const { error: insertError } = await dbAdmin
    .from('receipts')
    .upsert(
      {
        reference,
        reservation_id: reservationId,
        status: 'pending',
        attempts: 0,
        created_at: now,
        updated_at: now,
      },
      { onConflict: 'reference', ignoreDuplicates: true },
    );
  if (insertError) throw insertError;
  return getReceiptRow(reference);
}

async function markReceiptSent(reference: string, pdfPath: string | null): Promise<void> {
  const now = new Date().toISOString();
  const payload: Record<string, unknown> = {
    status: 'sent',
    last_error: null,
    updated_at: now,
    sent_at: now,
  };
  if (pdfPath) payload.pdf_path = pdfPath;
  const { error } = await dbAdmin.from('receipts').update(payload).eq('reference', reference);
  if (error) throw error;
}

async function markReceiptFailure(
  reference: string,
  message: string,
  opts: { attempts: number; terminal: boolean; pdfPath?: string | null },
): Promise<void> {
  const now = new Date().toISOString();
  const payload: Record<string, unknown> = {
    status: opts.terminal ? 'failed' : 'pending',
    attempts: opts.attempts,
    last_error: message.slice(0, 500),
    updated_at: now,
  };
  if (opts.pdfPath) payload.pdf_path = opts.pdfPath;
  const { error } = await dbAdmin
    .from('receipts')
    .update(payload)
    .eq('reference', reference)
    .neq('status', 'sent');
  if (error) throw error;
}

async function savePdfPath(reference: string, pdfPath: string): Promise<void> {
  const { error } = await dbAdmin
    .from('receipts')
    .update({ pdf_path: pdfPath, updated_at: new Date().toISOString() })
    .eq('reference', reference);
  if (error) {
    logger.warn('[receipt] Impossible d’enregistrer le chemin du PDF (non bloquant)', {
      reference,
      error: error.message,
    });
  }
}

/** Lit le PDF persisté si disponible. */
export async function readStoredReceiptPdf(reference: string): Promise<Buffer | null> {
  const row = await getReceiptRow(reference);
  const relative = row?.pdf_path || receiptPdfRelativePath(reference);
  const absolute = path.isAbsolute(relative)
    ? relative
    : path.join(storageRoot(), relative);
  try {
    return await fs.promises.readFile(absolute);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT') {
      logger.warn('[receipt] Lecture du PDF persisté impossible', { reference, code });
    }
    return null;
  }
}

/**
 * Génère le PDF si nécessaire, le persiste sur disque, et retourne le buffer.
 * Met aussi à jour `receipts.pdf_path` (best effort).
 */
export async function ensureReceiptPdf(
  data: ReceiptData,
  opts: { persistPath?: boolean } = {},
): Promise<{ buffer: Buffer; pdfPath: string }> {
  const relative = receiptPdfRelativePath(data.paymentReference);
  const absolute = receiptPdfAbsolutePath(data.paymentReference);

  const existing = await fs.promises.readFile(absolute).catch(() => null);
  if (existing && existing.length > 0) {
    if (opts.persistPath) await savePdfPath(data.paymentReference, relative);
    return { buffer: existing, pdfPath: relative };
  }

  const buffer = await renderReceiptPdf(data);
  await ensureReceiptsDir();
  const tmp = `${absolute}.tmp-${process.pid}-${Date.now()}`;
  await fs.promises.writeFile(tmp, buffer);
  await fs.promises.rename(tmp, absolute);
  if (opts.persistPath) await savePdfPath(data.paymentReference, relative);
  return { buffer, pdfPath: relative };
}

export function getReceiptMaxAttempts(): number {
  return MAX_SEND_ATTEMPTS;
}

async function claimReceiptForSend(reference: string, attempts: number): Promise<boolean> {
  const now = new Date().toISOString();
  const { data, error } = await dbAdmin
    .from('receipts')
    .update({ attempts: attempts + 1, updated_at: now, last_error: null })
    .eq('reference', reference)
    .eq('status', 'pending')
    .eq('attempts', attempts)
    .select('reference')
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

// ── Envoi (outbox) ──

/**
 * Génère/persiste le reçu puis envoie l'e-mail. Met à jour la ligne `receipts`.
 * Utilisé par le webhook (fire-and-forget) et par le job de retry.
 */
export async function sendPaymentReceiptEmail(reference: string): Promise<void> {
  // Pas de clé => pas d'envoi possible, on ne crée pas de ligne outbox bruyante.
  if (!process.env.RESEND_API_KEY) return;

  let claimedAttempts: number | null = null;
  try {
    const payment = await getPayment(reference);
    if (!payment || payment.purpose !== 'booking' || !payment.reservation_id) return;

    // Crée/récupère la ligne outbox avant tout (idempotent).
    const row = await ensureReceiptRow(reference, String(payment.reservation_id));
    if (!row || row.status === 'sent') return;

    if (payment.status !== 'succeeded') {
      await markReceiptFailure(reference, `Paiement non réussi (statut=${payment.status})`, {
        attempts: row.attempts ?? 0,
        terminal: true,
        pdfPath: row.pdf_path ?? null,
      });
      return;
    }

    if ((row.attempts ?? 0) >= MAX_SEND_ATTEMPTS) {
      await markReceiptFailure(reference, row.last_error || 'Nombre maximal de tentatives atteint', {
        attempts: row.attempts ?? 0,
        terminal: true,
        pdfPath: row.pdf_path ?? null,
      });
      return;
    }

    // Claim atomique : évite les doublons si webhook + job se chevauchent.
    const claimed = await claimReceiptForSend(reference, row.attempts ?? 0);
    if (!claimed) return;
    claimedAttempts = (row.attempts ?? 0) + 1;

    const [data, reservation] = await Promise.all([
      loadReceiptData(reference, String(payment.reservation_id)),
      getReservation(String(payment.reservation_id)),
    ]);

    if (!data || !reservation?.client_email) {
      await markReceiptFailure(reference, 'Données de reçu ou e-mail client introuvables', {
        attempts: claimedAttempts,
        terminal: true,
        pdfPath: row.pdf_path ?? null,
      });
      return;
    }

    // PDF : généré une fois puis persisté. Un échec PDF ne bloque pas l'envoi du lien.
    let pdfAttachment: { filename: string; content: Buffer } | undefined;
    let pdfPath: string | null = row.pdf_path ?? null;
    try {
      const pdf = await ensureReceiptPdf(data, { persistPath: true });
      pdfAttachment = { filename: receiptFileName(data), content: pdf.buffer };
      pdfPath = pdf.pdfPath;
    } catch (pdfError) {
      logger.warn('[receipt] Génération PDF impossible, envoi du lien uniquement', {
        reference,
        error: pdfError instanceof Error ? pdfError.message : pdfError,
      });
    }

    const result = await sendReceiptEmail({
      to: String(reservation.client_email),
      clientName: data.clientName,
      amount: data.totalPaid,
      reservationId: data.reservationId,
      receiptUrl: receiptUrl(reference, String(payment.reservation_id)),
      pdfAttachment,
    });

    if (result === 'sent') {
      await markReceiptSent(reference, pdfPath);
      logger.info('[receipt] Reçu envoyé', { reference, reservationId: payment.reservation_id });
      return;
    }

    // skipped (clé absente) : ne devrait pas arriver vu le guard initial, mais sûr.
    await markReceiptFailure(reference, 'RESEND_API_KEY absent', {
      attempts: claimedAttempts,
      terminal: true,
      pdfPath,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('[receipt] Envoi du reçu impossible (sera retenté)', { reference, error: message });
    // Persiste l'échec pour le retry job (si la tentative a été claimée).
    if (claimedAttempts !== null) {
      try {
        const current = await getReceiptRow(reference);
        if (current && current.status !== 'sent') {
          await markReceiptFailure(reference, message, {
            attempts: claimedAttempts,
            terminal: claimedAttempts >= MAX_SEND_ATTEMPTS,
            pdfPath: current.pdf_path,
          });
        }
      } catch (persistError) {
        logger.warn('[receipt] Impossible d’enregistrer l’échec d’envoi', {
          reference,
          error: persistError instanceof Error ? persistError.message : persistError,
        });
      }
    }
  }
}
