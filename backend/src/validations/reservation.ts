import { z } from 'zod';
import { dateStringSchema, emailSchema, idSchema, withoutPhoneNumber } from './common';
import { paymentReferenceSchema } from './payments';
import { computeDateFin, DUREE_MAX_MOIS, DUREE_MAX_NUIT, type DureeUnite } from '../utils/duration';

const phoneSchema = z
  .string()
  .trim()
  .max(30)
  .refine((value) => value === '' || /^[\d\s+()-]{6,}$/.test(value), 'Numéro de téléphone invalide')
  .optional()
  .default('');

/** Date du jour (UTC) au format YYYY-MM-DD : plancher des séjours réservables. */
export function todayUtcDateString(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export const RESERVATION_DATE_IN_PAST_MESSAGE = 'La date de début ne peut pas être dans le passé';

export const reservationCreateSchema = z
  .object({
    // Affiché dans les avis publics et aux gérants : pas de coordonnées.
    client_name: withoutPhoneNumber(z.string().trim().min(1).max(200)),
    client_email: emailSchema,
    client_phone: phoneSchema,
    room_id: idSchema,
    room_title: z.string().trim().min(1).max(300),
    date_debut: dateStringSchema,
    date_fin: dateStringSchema,
    duree_nombre: z.number().int().min(1).max(1000000),
    duree_unite: z.enum(['nuit', 'mois']),
    montant: z.number().int().positive().max(1000000000),
    // Clé d'idempotence générée côté client : un rejeu de la même soumission
    // (file offline, timeout, retry) renvoie la réservation existante.
    client_key: z
      .string()
      .trim()
      .min(8)
      .max(64)
      .regex(/^[A-Za-z0-9_-]+$/, 'Clé d\'idempotence invalide')
      .optional(),
  })
  .strict()
  .superRefine((data, context) => {
    const addIssue = (path: ('duree_nombre' | 'date_debut' | 'date_fin')[], message: string) => {
      context.addIssue({ code: z.ZodIssueCode.custom, path, message });
    };

    // 0. Aucun séjour dans le passé (plancher : date du jour UTC).
    if (
      dateStringSchema.safeParse(data.date_debut).success &&
      data.date_debut < todayUtcDateString()
    ) {
      addIssue(['date_debut'], RESERVATION_DATE_IN_PAST_MESSAGE);
    }

    // 1. Plafond de durée selon l'unité (366 nuits / 24 mois).
    if (typeof data.duree_nombre === 'number' && Number.isInteger(data.duree_nombre)) {
      const max = data.duree_unite === 'mois' ? DUREE_MAX_MOIS : DUREE_MAX_NUIT;
      if (data.duree_nombre > max) {
        addIssue(['duree_nombre'], `La durée ne peut pas dépasser ${max} ${data.duree_unite}(s)`);
      }
    }

    // 2. L'ordre des dates reste vérifié (message historique conservé).
    if (new Date(data.date_fin) <= new Date(data.date_debut)) {
      addIssue(['date_fin'], 'La date de fin doit être après la date de début');
    }

    // 3. date_fin doit être EXACTEMENT date_debut + durée : le client calcule,
    //    le serveur vérifie (source de vérité pour les conflits de disponibilité).
    const datesValid =
      dateStringSchema.safeParse(data.date_debut).success &&
      dateStringSchema.safeParse(data.date_fin).success;
    const dureeValid =
      typeof data.duree_nombre === 'number' &&
      (data.duree_unite === 'nuit' || data.duree_unite === 'mois');
    if (datesValid && dureeValid) {
      const expected = computeDateFin(data.date_debut, data.duree_nombre, data.duree_unite as DureeUnite);
      if (expected !== data.date_fin) {
        addIssue(
          ['date_fin'],
          `La date de fin doit correspondre à la durée demandée (${data.duree_nombre} ${data.duree_unite}(s) → ${expected})`,
        );
      }
    }
  });

export const reservationStatusSchema = z
  .object({
    statut: z.enum(['confirmee', 'annulee']),
  })
  .strict();

/**
 * Motif obligatoire d'une décision gérant (annulation d'une confirmée, no-show).
 * Le motif est journalisé et communiqué au client : borné pour éviter les
 * messages abusifs ou illisibles.
 */
export const reservationReasonSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(3, 'Le motif est obligatoire (3 caractères minimum)')
      .max(500, 'Le motif est trop long'),
  })
  .strict();

/**
 * Confirmation du retour de checkout d'une réservation.
 *
 * La `reference` (`PAY-…`) est la clé de corrélation de bout en bout : elle
 * identifie le paiement, donc la réservation. Aucune donnée personnelle n'est
 * demandée au navigateur.
 */
export const reservationPaymentConfirmSchema = z
  .object({
    reference: paymentReferenceSchema,
    /** Jeton signé extrait de l'URL de retour (chemin `/paiement/:token`). */
    confirm_token: z.string().trim().min(10).max(2000),
  })
  .strict();

export const reservationCheckQuerySchema = z
  .object({
    room_id: idSchema,
    date_debut: dateStringSchema,
    date_fin: dateStringSchema,
    exclude_id: idSchema.optional(),
  })
  .strict()
  .superRefine((data, context) => {
    if (
      dateStringSchema.safeParse(data.date_debut).success &&
      data.date_debut < todayUtcDateString()
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['date_debut'],
        message: RESERVATION_DATE_IN_PAST_MESSAGE,
      });
    }
    if (new Date(data.date_fin) <= new Date(data.date_debut)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['date_fin'],
        message: 'La date de fin doit être après la date de début',
      });
    }
  });

export const clientReservationQuerySchema = z
  .object({
    email: emailSchema.optional(),
  })
  .strict();
