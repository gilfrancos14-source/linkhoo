import { describe, expect, it } from 'vitest';
import {
  TRANSFER_AMOUNT_LIMITS,
  floorTransferAmount,
  validateTransferAmount,
} from '../payments/cinetpay/transfers';
import { splitCancellationFee } from '../payments/cancellation';

describe('floorTransferAmount', () => {
  it('arrondit AU PLUS BAS au multiple de 5', () => {
    expect(floorTransferAmount(10000)).toBe(10000);
    expect(floorTransferAmount(10002)).toBe(10000);
    expect(floorTransferAmount(10004)).toBe(10000);
    expect(floorTransferAmount(9703)).toBe(9700);
    expect(floorTransferAmount(203)).toBe(200);
  });

  it('renvoie 0 pour les montants nuls, négatifs ou non finis', () => {
    expect(floorTransferAmount(0)).toBe(0);
    expect(floorTransferAmount(-12)).toBe(0);
    expect(floorTransferAmount(Number.NaN)).toBe(0);
    expect(floorTransferAmount(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('ne dépasse jamais le montant demandé (le client n est pas surpayé)', () => {
    for (const raw of [1, 199, 200, 201, 204, 505, 9999, 10002]) {
      const snapped = floorTransferAmount(raw);
      expect(snapped).toBeLessThanOrEqual(raw);
      expect(snapped % 5).toBe(0);
    }
  });
});

describe('arrondi + retenue d annulation CinetPay', () => {
  it('produit un montant valide pour CinetPay quand l arrondi reste au-dessus du minimum', () => {
    for (const raw of [10000, 9999, 10002, 2503, 505]) {
      const snapped = floorTransferAmount(raw);
      expect(validateTransferAmount('CI', snapped).valid).toBe(true);
    }
  });

  it('le client reçoit 97 % arrondi au multiple de 5 inférieur, la retenue est inchangée', () => {
    const total = 10002;
    const { platformFee, gerantFee, clientAmount } = splitCancellationFee(total);
    const payout = floorTransferAmount(clientAmount);
    expect(payout).toBeLessThanOrEqual(clientAmount);
    expect(payout % 5).toBe(0);
    expect(platformFee + gerantFee).toBe(total - clientAmount);
    // Le reliquat (0 à 4 unités) reste absorbé par la plateforme.
    expect(platformFee + gerantFee + payout).toBeLessThanOrEqual(total);
    expect(total - (platformFee + gerantFee + payout)).toBeLessThan(5);
  });

  it('laisse passer les marchés sans transfert (min=max=0) sans arrondi', () => {
    for (const market of ['NE', 'CG', 'GA'] as const) {
      expect(TRANSFER_AMOUNT_LIMITS[market]).toEqual({ min: 0, max: 0, currency: expect.any(String) });
      expect(validateTransferAmount(market, floorTransferAmount(10000)).valid).toBe(false);
    }
  });
});
