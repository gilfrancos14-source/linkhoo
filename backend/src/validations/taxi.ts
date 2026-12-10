import { z } from 'zod';
import { optionalText } from './common';

const driverNoteSchema = z.number().int().min(1).max(5);

/** Note qu'un client laisse sur un chauffeur après une mission terminée. */
export const driverRatingCreateSchema = z
  .object({
    note: driverNoteSchema,
    commentaire: optionalText(1000),
  })
  .strict();

export type DriverRatingCreateInput = z.infer<typeof driverRatingCreateSchema>;
