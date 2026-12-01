import { z } from 'zod';
import { marketSchema } from './common';

export const roleSchema = z.enum(['client', 'gerant']);

export const bootstrapSchema = z
  .object({
    role: roleSchema,
    market: marketSchema.optional(),
    /** Signaux navigateur utilisés pour vérifier le pays déclaré. */
    timezone: z.string().trim().max(100).optional(),
    languages: z.string().trim().max(200).optional(),
  })
  .strict();

export type AuthRole = z.infer<typeof roleSchema>;
