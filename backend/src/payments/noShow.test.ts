import { describe, expect, it } from 'vitest';
import {
  NO_SHOW_DELAY_HOURS,
  NO_SHOW_TOO_EARLY_MESSAGE,
  canMarkNoShow,
  noShowEligibleAt,
  noShowEligibleAtIso,
} from './noShow';

const ARRIVAL = '2031-06-15';

describe('règle no-show (date_debut + 24 h)', () => {
  it('expose une échéance 24 h après l’arrivée prévue (minuit UTC)', () => {
    expect(NO_SHOW_DELAY_HOURS).toBe(24);
    expect(noShowEligibleAt(ARRIVAL)?.toISOString()).toBe('2031-06-16T00:00:00.000Z');
    expect(noShowEligibleAtIso(ARRIVAL)).toBe('2031-06-16T00:00:00.000Z');
  });

  it('refuse le no-show avant l’échéance et l’autorise à partir de l’échéance', () => {
    expect(canMarkNoShow(ARRIVAL, new Date('2031-06-15T12:00:00.000Z'))).toBe(false);
    expect(canMarkNoShow(ARRIVAL, new Date('2031-06-15T23:59:59.999Z'))).toBe(false);
    expect(canMarkNoShow(ARRIVAL, new Date('2031-06-16T00:00:00.000Z'))).toBe(true);
    expect(canMarkNoShow(ARRIVAL, new Date('2031-06-17T08:30:00.000Z'))).toBe(true);
  });

  it('refuse quand la date d’arrivée est absente ou illisible', () => {
    expect(noShowEligibleAt(null)).toBeNull();
    expect(noShowEligibleAt('')).toBeNull();
    expect(noShowEligibleAt('pas-une-date')).toBeNull();
    expect(noShowEligibleAtIso('2031-13-99')).toBeNull();
    expect(canMarkNoShow(null, new Date('2031-06-17T00:00:00.000Z'))).toBe(false);
  });

  it('porte le délai de 24 h dans le message d’erreur', () => {
    expect(NO_SHOW_TOO_EARLY_MESSAGE).toContain('24 h');
  });
});
