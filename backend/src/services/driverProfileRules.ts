export type DriverProfileUpdate = {
  firstName?: string;
  lastName?: string;
  email?: string;
  phoneNumber?: string;
  address?: string;
};

export type DriverProfileValidationResult =
  | { ok: true; updates: DriverProfileUpdate }
  | { ok: false; error: string };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+?[0-9\s().-]{6,25}$/;

type FieldRule = {
  key: keyof DriverProfileUpdate;
  emptyMessage: string;
  max: number;
  tooLongMessage: string;
  invalidMessage?: string;
  validate?: (value: string) => boolean;
};

const FIELD_RULES: FieldRule[] = [
  {
    key: 'firstName',
    emptyMessage: 'Le prénom est requis.',
    max: 80,
    tooLongMessage: 'Le prénom est trop long.',
  },
  {
    key: 'lastName',
    emptyMessage: 'Le nom est requis.',
    max: 80,
    tooLongMessage: 'Le nom est trop long.',
  },
  {
    key: 'email',
    emptyMessage: "L'email est requis.",
    max: 255,
    tooLongMessage: "L'email est trop long.",
    invalidMessage: 'Adresse email invalide.',
    validate: (value) => EMAIL_PATTERN.test(value),
  },
  {
    key: 'phoneNumber',
    emptyMessage: 'Le numéro de téléphone est requis.',
    max: 25,
    tooLongMessage: 'Le numéro de téléphone est trop long.',
    invalidMessage: 'Numéro de téléphone invalide.',
    validate: (value) => PHONE_PATTERN.test(value),
  },
  {
    key: 'address',
    emptyMessage: "L'adresse est requise.",
    max: 255,
    tooLongMessage: "L'adresse est trop longue.",
  },
];

/**
 * Valide et normalise le payload PATCH /profile. Les champs absents ne sont
 * pas touchés ; un payload sans champ reconnu est refusé.
 */
export function validateDriverProfileUpdate(body: unknown): DriverProfileValidationResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Données invalides.' };
  }
  const input = body as Record<string, unknown>;
  const updates: DriverProfileUpdate = {};

  for (const rule of FIELD_RULES) {
    const raw = input[rule.key];
    if (raw === undefined) continue;
    if (typeof raw !== 'string') {
      return { ok: false, error: rule.invalidMessage ?? rule.emptyMessage };
    }
    const value = raw.trim();
    if (!value) {
      return { ok: false, error: rule.emptyMessage };
    }
    if (value.length > rule.max) {
      return { ok: false, error: rule.tooLongMessage };
    }
    if (rule.validate && !rule.validate(value)) {
      return { ok: false, error: rule.invalidMessage ?? rule.emptyMessage };
    }
    updates[rule.key] = value;
  }

  if (Object.keys(updates).length === 0) {
    return { ok: false, error: 'Aucune modification fournie.' };
  }
  return { ok: true, updates };
}
