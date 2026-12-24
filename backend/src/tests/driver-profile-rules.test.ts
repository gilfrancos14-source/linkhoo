import { describe, expect, it } from 'vitest';
import { validateDriverProfileUpdate } from '../services/driverProfileRules';

describe('validateDriverProfileUpdate', () => {
  it('accepte et normalise un payload partiel valide', () => {
    const result = validateDriverProfileUpdate({
      firstName: '  Awa  ',
      phoneNumber: '+225 07 00 00 00',
    });
    expect(result).toEqual({
      ok: true,
      updates: {
        firstName: 'Awa',
        phoneNumber: '+225 07 00 00 00',
      },
    });
  });

  it('refuse un corps vide ou uniquement des champs inconnus', () => {
    expect(validateDriverProfileUpdate({})).toEqual({
      ok: false,
      error: 'Aucune modification fournie.',
    });
    expect(validateDriverProfileUpdate({ status: 'verified' })).toEqual({
      ok: false,
      error: 'Aucune modification fournie.',
    });
  });

  it('refuse un corps non objet', () => {
    expect(validateDriverProfileUpdate(null).ok).toBe(false);
    expect(validateDriverProfileUpdate([]).ok).toBe(false);
  });

  it('refuse un champ vide, non textuel ou trop long', () => {
    expect(validateDriverProfileUpdate({ lastName: '   ' })).toEqual({
      ok: false,
      error: 'Le nom est requis.',
    });
    expect(validateDriverProfileUpdate({ address: 12 }).ok).toBe(false);
    expect(validateDriverProfileUpdate({ firstName: 'x'.repeat(81) })).toEqual({
      ok: false,
      error: 'Le prénom est trop long.',
    });
  });

  it('valide le format de l email et du téléphone', () => {
    expect(validateDriverProfileUpdate({ email: 'not-an-email' })).toEqual({
      ok: false,
      error: 'Adresse email invalide.',
    });
    expect(validateDriverProfileUpdate({ email: 'awa@example.com' }).ok).toBe(true);
    expect(validateDriverProfileUpdate({ phoneNumber: 'abc' })).toEqual({
      ok: false,
      error: 'Numéro de téléphone invalide.',
    });
  });
});
