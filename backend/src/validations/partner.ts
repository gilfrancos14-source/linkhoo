import { z } from 'zod';
import { emailSchema, idParamsSchema } from './common';

/**
 * Numéro d'un contact partenaire. Le partenaire peut être dans n'importe quel
 * marché (le gérant principal n'est pas limité), donc on valide une forme
 * internationale simple plutôt qu'un indicatif national.
 */
export const partnerPhoneSchema = z
  .string()
  .trim()
  .min(8)
  .max(20)
  .refine(
    (value) => {
      const digits = value.replace(/\D/g, '');
      return digits.length >= 8 && digits.length <= 15;
    },
    { message: 'Numéro de téléphone invalide' },
  );

export const partnerCreateSchema = z
  .object({
    nom: z.string().trim().min(1).max(100),
    prenom: z.string().trim().max(100).optional(),
    phone: partnerPhoneSchema,
    email: emailSchema.optional(),
  })
  .strict();

export const partnerUpdateSchema = z
  .object({
    nom: z.string().trim().min(1).max(100).optional(),
    prenom: z.string().trim().max(100).optional(),
    phone: partnerPhoneSchema.optional(),
    email: emailSchema.optional(),
  })
  .strict();

export { idParamsSchema };
