import { describe, expect, it } from 'vitest';
import {
  computeTaxiFare,
  missionPricingSourceToLegSource,
  type RouteLegEstimate,
} from '../services/taxiPricing';

describe('missionPricingSourceToLegSource', () => {
  it('conserve la source réelle d une mission (google reste google)', () => {
    expect(missionPricingSourceToLegSource('google')).toBe('google');
    expect(missionPricingSourceToLegSource('ors')).toBe('ors');
    expect(missionPricingSourceToLegSource('osrm')).toBe('osrm');
    expect(missionPricingSourceToLegSource('mixed')).toBe('mixed');
  });

  it('tolere les variations de casse', () => {
    expect(missionPricingSourceToLegSource('GOOGLE')).toBe('google');
    expect(missionPricingSourceToLegSource(' Ors ')).toBe('ors');
  });

  it('retombe sur fallback pour une valeur inconnue, vide ou absente', () => {
    expect(missionPricingSourceToLegSource('fallback')).toBe('fallback');
    expect(missionPricingSourceToLegSource(null)).toBe('fallback');
    expect(missionPricingSourceToLegSource(undefined)).toBe('fallback');
    expect(missionPricingSourceToLegSource('')).toBe('fallback');
    expect(missionPricingSourceToLegSource('haversine')).toBe('fallback');
  });
});

describe('computeTaxiFare — pricingSource', () => {
  const leg = (source: RouteLegEstimate['source'], distanceMeters = 5000): RouteLegEstimate => ({
    distanceMeters,
    durationSeconds: 600,
    source,
  });

  it('propage google quand les deux jambes viennent de Google', () => {
    const quote = computeTaxiFare({
      approach: leg('google'),
      trip: leg('google'),
      config: { pricePerKm: 500 },
    });
    expect(quote.pricingSource).toBe('google');
  });

  it('propage ors quand les deux jambes viennent d OpenRouteService', () => {
    const quote = computeTaxiFare({
      approach: leg('ors'),
      trip: leg('ors'),
      config: { pricePerKm: 500 },
    });
    expect(quote.pricingSource).toBe('ors');
  });

  it('produit mixed quand approach et trip viennent de providers differents', () => {
    const quote = computeTaxiFare({
      approach: leg('google'),
      trip: leg('ors'),
      config: { pricePerKm: 500 },
    });
    expect(quote.pricingSource).toBe('mixed');
  });

  it('ignore la jambe unavailable quand l approche est absente', () => {
    const quote = computeTaxiFare({
      approach: leg('unavailable', 0),
      trip: leg('google'),
      config: { pricePerKm: 500 },
    });
    expect(quote.pricingSource).toBe('google');
    expect(quote.approachSource).toBe('unavailable');
  });
});