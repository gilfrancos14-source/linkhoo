import { describe, expect, it } from 'vitest';
import { computeTaxiEarning, TAXI_COMMISSION_PERCENT } from './taxiCommission';

describe('commission taxi (15 %)', () => {
  it('retient 15 % du brut et crédite le net au chauffeur', () => {
    expect(TAXI_COMMISSION_PERCENT).toBe(15);
    expect(computeTaxiEarning(2_000)).toEqual({
      gross: 2_000,
      commissionPercent: 15,
      commission: 300,
      driverEarning: 1_700,
    });
    expect(computeTaxiEarning(5_000)).toEqual({
      gross: 5_000,
      commissionPercent: 15,
      commission: 750,
      driverEarning: 4_250,
    });
  });

  it('arrondit la commission au franc et ne perd jamais de montant', () => {
    for (const amount of [1, 7, 33, 99, 101, 1_234, 123_456]) {
      const earning = computeTaxiEarning(amount);
      expect(earning.commission + earning.driverEarning).toBe(amount);
      expect(earning.commission).toBe(Math.round((amount * 15) / 100));
    }
  });

  it('ne produit ni commission ni crédit sur un montant nul, négatif ou invalide', () => {
    for (const amount of [0, -500, Number.NaN, null, undefined, 'abc']) {
      expect(computeTaxiEarning(amount)).toEqual({
        gross: 0,
        commissionPercent: 15,
        commission: 0,
        driverEarning: 0,
      });
    }
    expect(computeTaxiEarning('2500')).toMatchObject({ gross: 2_500, driverEarning: 2_125 });
  });

  it('ne crédite jamais plus que le brut même sur un petit montant', () => {
    const earning = computeTaxiEarning(2);
    expect(earning.commission).toBeLessThanOrEqual(earning.gross);
    expect(earning.driverEarning).toBeGreaterThanOrEqual(0);
  });
});
