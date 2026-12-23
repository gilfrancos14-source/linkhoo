import type { ContactMessageInput } from '../validations/contact';

// ── Envoi d'email de contact (formulaire « Contactez-nous ») ──
//
// Production : Resend en appel REST (HTTPS/443) — aucune dépendance npm,
// aucune dépendance au port 25 ni à la réputation de l'IP du VPS (LWS),
// SPF/DKIM gérés côté fournisseur une fois le domaine vérifié.
//
// Repli sans tiers : remplacer l'implémentation de `sendContactEmail` par un
// envoi SMTP (nodemailer, port 465 SSL vers le SMTP LWS ou relais Mailjet).
// La signature est volontairement stable : un seul fichier à changer.

const RESEND_API_URL = 'https://api.resend.com/emails';
const SEND_TIMEOUT_MS = 10_000;

const SUJET_LIBELLES: Record<string, string> = {
  reservation: 'Réservation',
  'compte-gerant': 'Compte gérant',
  partenariat: 'Partenariat',
  presse: 'Presse',
  autre: 'Autre demande',
};

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * CORRECTIF SÉCURITÉ : neutralise toute injection de header SMTP via CR/LF.
 *
 * Un `\r\n` dans le subject permettrait à un attaquant de fermer la ligne
 * `Subject:` et d'injecter des headers arbitraires (`Bcc:`, `Reply-To:`)
 * si le provider n'assainit pas lui-même. On refuse aussi les autres
 * caractères de contrôle ASCII.
 *
 * Tronque à 200 caractères : un subject de contact n'a pas besoin d'être
 * plus long, et Resend tronque de toute façon au-delà.
 */
function sanitizeHeaderValue(value: string): string {
  return value
    .replace(/[\r\n]+/g, ' ')
    // eslint-disable-next-line no-control-regex -- volontaire : refus explicite des caractères de contrôle pour bloquer l'injection d'en-têtes documentée ci-dessus
    .replace(/[\x00-\x1F\x7F]/g, '')
    .slice(0, 200);
}

function row(label: string, value: string): string {
  if (!value) return '';
  return `<tr><td style="padding:6px 12px 6px 0;color:#5b6b7a;white-space:nowrap;">${escapeHtml(label)}</td><td style="padding:6px 0;color:#12263a;">${escapeHtml(value)}</td></tr>`;
}

export interface ContactEmail {
  subject: string;
  html: string;
  text: string;
}

export function buildContactEmail(input: ContactMessageInput): ContactEmail {
  const nomComplet = [input.nom, input.prenom].filter(Boolean).join(' ');
  const sujetLibelle = SUJET_LIBELLES[input.sujet] ?? SUJET_LIBELLES.autre;

  // CORRECTIF : sanitize chaque champ user avant concaténation dans le subject.
  const subject = sanitizeHeaderValue(
    `[Contact Linkehoo] ${input.pays} — ${sujetLibelle} — ${nomComplet}`,
  );

  const rows = [
    row('Nom', input.nom),
    row('Prénom', input.prenom),
    row('Email', input.email),
    row('Téléphone', input.telephone),
    row('Pays', input.pays),
    row('Sujet', sujetLibelle),
    row('Marché', input.market ?? ''),
  ].join('');

  const html = [
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#12263a;">',
    '<h2 style="margin:0 0 12px;font-size:18px;">Nouveau message depuis le formulaire de contact</h2>',
    `<table style="border-collapse:collapse;">${rows}</table>`,
    '<p style="margin:16px 0 6px;color:#5b6b7a;">Message :</p>',
    `<div style="padding:12px;background:#f4f7fa;border-radius:6px;white-space:pre-wrap;">${escapeHtml(input.message)}</div>`,
    '</div>',
  ].join('\n');

  const text = [
    'Nouveau message depuis le formulaire de contact',
    `Nom : ${input.nom}`,
    `Prénom : ${input.prenom}`,
    `Email : ${input.email}`,
    `Téléphone : ${input.telephone}`,
    `Pays : ${input.pays}`,
    `Sujet : ${sujetLibelle}`,
    `Marché : ${input.market ?? ''}`,
    '',
    'Message :',
    input.message,
  ].join('\n');

  return { subject, html, text };
}

/**
 * Envoie le message à l'administrateur. Rejette si la clé API manque, si le
 * fournisseur répond hors 2xx ou si le délai est dépassé — l'appelant décide
 * du statut HTTP (502) et conserve la saisie côté client.
 */
export async function sendContactEmail(input: ContactMessageInput): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.MAIL_FROM ?? 'Linkehoo <no-reply@linkehoo.com>';
  const to = process.env.CONTACT_ADMIN_EMAIL ?? 'contact@linkehoo.com';

  if (!apiKey) {
    throw new Error('RESEND_API_KEY manquant : envoi de mail de contact impossible.');
  }

  const { subject, html, text } = buildContactEmail(input);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);

  try {
    const res = await fetch(RESEND_API_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [to],
        reply_to: input.email,
        subject,
        html,
        text,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`Resend a répondu ${res.status}${detail ? ` : ${detail.slice(0, 200)}` : ''}`);
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Délai dépassé lors de l\u2019envoi du message.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// ── E-mails transactionnels envoyés au client ──
//
// Même transport que le formulaire de contact (Resend REST), mais l'échec est
// non bloquant : l'appelant envoie la notification « fire and forget » après
// avoir commité la notification en base. Le mail est donc un complément, jamais
// la source de vérité (la cloche/bannière reste le canal principal).

export interface ClientNotificationEmailInput {
  readonly to: string;
  readonly subject: string;
  readonly title: string;
  readonly message: string;
  /** Chemin interne uniquement (jamais une URL arbitraire). */
  readonly actionPath?: string;
  readonly actionLabel?: string;
}

function safeActionUrl(actionPath?: string): string | null {
  if (!actionPath) return null;
  // On n'accepte qu'un chemin local : évite l'injection de lien externe ou de
  // `javascript:` dans un mail transactionnel.
  if (!/^\/[A-Za-z0-9/?=&._-]*$/.test(actionPath)) return null;
  const base = (process.env.APP_PUBLIC_URL ?? '').replace(/\/+$/, '');
  return base ? `${base}${actionPath}` : null;
}

export function buildClientNotificationEmail(input: ClientNotificationEmailInput): ContactEmail {
  const subject = sanitizeHeaderValue(`[Linkehoo] ${input.subject}`);
  const actionUrl = safeActionUrl(input.actionPath);
  const actionLabel = actionUrl ? (input.actionLabel ?? 'Voir sur Linkehoo') : null;

  const html = [
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#12263a;max-width:600px;">',
    '<h2 style="margin:0 0 16px;font-size:19px;">' + escapeHtml(input.title) + '</h2>',
    '<p style="margin:0 0 16px;line-height:1.6;">' + escapeHtml(input.message) + '</p>',
    actionUrl
      ? '<p style="margin:20px 0;"><a href="' + escapeHtml(actionUrl) +
        '" style="display:inline-block;padding:11px 18px;background:#6d3fd9;color:#fff;text-decoration:none;border-radius:6px;">' +
        escapeHtml(actionLabel as string) + '</a></p>'
      : '',
    '<p style="margin:24px 0 0;color:#6b7a88;font-size:12px;">Cet e-mail a été envoyé par Linkehoo. Merci de ne pas y répondre.</p>',
    '</div>',
  ].join('\n');

  const text = [
    input.title,
    '',
    input.message,
    actionUrl ? `\n${actionLabel} : ${actionUrl}` : '',
    '',
    'Cet e-mail a été envoyé par Linkehoo. Merci de ne pas y répondre.',
  ].join('\n');

  return { subject, html, text };
}

export interface ReceiptEmailInput {
  readonly to: string;
  readonly clientName: string;
  readonly amount: string;
  readonly reservationId: string;
  /** URL signée servie par /api/receipts/:token. */
  readonly receiptUrl: string;
  /** Pièce jointe PDF du reçu (optionnelle). */
  readonly pdfAttachment?: {
    readonly filename: string;
    readonly content: Buffer;
  };
}

export function buildReceiptEmail(input: ReceiptEmailInput): ContactEmail {
  const subject = sanitizeHeaderValue('[Linkehoo] Votre reçu de paiement Linkehoo');
  const url = input.receiptUrl.startsWith('https://') ? input.receiptUrl : '';
  const safeUrl = escapeHtml(url);

  const html = [
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#12263a;max-width:600px;">',
    '<h2 style="margin:0 0 16px;font-size:19px;">Votre paiement est confirmé</h2>',
    `<p style="margin:0 0 8px;">Bonjour ${escapeHtml(input.clientName)},</p>`,
    `<p style="margin:0 0 18px;line-height:1.6;">Votre réservation <strong>${escapeHtml(input.reservationId)}</strong> a été réglée (${escapeHtml(input.amount)}). Vous pouvez télécharger ou imprimer votre reçu en PDF :</p>`,
    safeUrl
      ? `<p style="margin:24px 0;"><a href="${safeUrl}" style="display:inline-block;padding:12px 20px;background:#f7941d;color:#0d2c46;text-decoration:none;border-radius:6px;font-weight:bold;">Télécharger mon reçu</a></p>`
      : '',
    '<p style="margin:18px 0 0;color:#6b7a88;font-size:12px;">Ce lien est personnel et valable 90 jours. Si le bouton ne fonctionne pas, copiez cette adresse dans votre navigateur :</p>',
    `<p style="margin:6px 0;color:#6b7a88;font-size:11px;word-break:break-all;">${safeUrl}</p>`,
    '<p style="margin:24px 0 0;color:#6b7a88;font-size:12px;">Une question ? contact@linkehoo.com</p>',
    '</div>',
  ].join('\n');

  const text = [
    'Votre paiement est confirmé',
    '',
    `Bonjour ${input.clientName},`,
    `Votre réservation ${input.reservationId} a été réglée (${input.amount}).`,
    'Téléchargez votre reçu :',
    url,
    '',
    'Une question ? contact@linkehoo.com',
  ].join('\n');

  return { subject, html, text };
}

/** Envoi non bloquant : absence de clé ou erreur réseau => simple avertissement. */
export async function sendClientNotificationEmail(
  input: ClientNotificationEmailInput,
): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return;

  const from = process.env.MAIL_FROM ?? 'Linkehoo <no-reply@linkehoo.com>';
  const { subject, html, text } = buildClientNotificationEmail(input);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);

  try {
    const res = await fetch(RESEND_API_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from, to: [input.to], subject, html, text }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      console.warn(`[mailer] Échec e-mail client ${res.status} : ${detail.slice(0, 180)}`);
    }
  } catch (err) {
    console.warn('[mailer] Échec e-mail client :', err instanceof Error ? err.message : err);
  } finally {
    clearTimeout(timer);
  }
}

export type ReceiptEmailSendResult = 'sent' | 'skipped';

/**
 * Envoie l'e-mail de confirmation de paiement avec le lien du reçu PDF.
 * - Retourne `'skipped'` si RESEND_API_KEY est absent (pas d'envoi possible).
 * - Retourne `'sent'` en cas de succès.
 * - Lève une erreur en cas d'échec (HTTP non-2xx, timeout, réseau) pour que
 *   l'appelant puisse marquer le reçu comme à retenter.
 */
export async function sendReceiptEmail(input: ReceiptEmailInput): Promise<ReceiptEmailSendResult> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.warn('[mailer] RESEND_API_KEY absent : e-mail de reçu ignoré');
    return 'skipped';
  }

  const from = process.env.MAIL_FROM ?? 'Linkehoo <no-reply@linkehoo.com>';
  const { subject, html, text } = buildReceiptEmail(input);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);

  try {
    const attachments = input.pdfAttachment
      ? [
          {
            filename: input.pdfAttachment.filename,
            content: input.pdfAttachment.content.toString('base64'),
          },
        ]
      : undefined;

    const res = await fetch(RESEND_API_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [input.to],
        subject,
        html,
        text,
        ...(attachments ? { attachments } : {}),
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`Resend ${res.status}: ${detail.slice(0, 180)}`);
    }
    return 'sent';
  } finally {
    clearTimeout(timer);
  }
}