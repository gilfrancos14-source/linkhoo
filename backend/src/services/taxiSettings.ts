import { dbAdmin } from '../config/db';
import { MARKET_CODES, isMarketCode, type MarketCode } from '../config/markets';

export interface TaxiMarketSetting {
  market: MarketCode;
  price_per_km: number;
  currency: string;
  updated_at: string | null;
  updated_by: string | null;
}

const DEFAULT_PRICE_PER_KM = 500;
const DEFAULT_CURRENCY = 'XOF';

export async function listTaxiMarketSettings(): Promise<TaxiMarketSetting[]> {
  const { data, error } = await dbAdmin
    .from('taxi_market_settings')
    .select('market, price_per_km, currency, updated_at, updated_by')
    .order('market', { ascending: true });
  if (error) throw error;
  const rows = (data || []) as any[];
  const byMarket = new Map<string, TaxiMarketSetting>();
  for (const r of rows) {
    if (!isMarketCode(r.market)) continue;
    byMarket.set(r.market, {
      market: r.market,
      price_per_km: Number(r.price_per_km),
      currency: String(r.currency || DEFAULT_CURRENCY),
      updated_at: r.updated_at ?? null,
      updated_by: r.updated_by ?? null,
    });
  }
  // Ensure all markets present
  return MARKET_CODES.map((m) => byMarket.get(m) || {
    market: m,
    price_per_km: DEFAULT_PRICE_PER_KM,
    currency: DEFAULT_CURRENCY,
    updated_at: null,
    updated_by: null,
  });
}

export async function getTaxiPricePerKm(market?: string | null): Promise<number> {
  const m = (market || '').trim().toUpperCase();
  if (!isMarketCode(m)) return DEFAULT_PRICE_PER_KM;
  const { data, error } = await dbAdmin
    .from('taxi_market_settings')
    .select('price_per_km')
    .eq('market', m)
    .maybeSingle();
  if (error || !data) return DEFAULT_PRICE_PER_KM;
  const n = Number((data as any).price_per_km);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_PRICE_PER_KM;
}

export async function upsertTaxiMarketSetting(input: {
  market: string;
  price_per_km: number;
  updated_by?: string | null;
}): Promise<TaxiMarketSetting> {
  const market = input.market.trim().toUpperCase();
  if (!isMarketCode(market)) throw new Error('Marché invalide');
  const price = Number(input.price_per_km);
  if (!Number.isFinite(price) || price <= 0) throw new Error('Prix par km invalide');
  const payload = {
    market,
    price_per_km: price,
    currency: DEFAULT_CURRENCY,
    updated_at: new Date().toISOString(),
    updated_by: input.updated_by ?? null,
  };
  const { data, error } = await dbAdmin
    .from('taxi_market_settings')
    .upsert(payload, { onConflict: 'market' })
    .select('market, price_per_km, currency, updated_at, updated_by')
    .single();
  if (error) throw error;
  const r: any = data;
  return {
    market: r.market,
    price_per_km: Number(r.price_per_km),
    currency: String(r.currency || DEFAULT_CURRENCY),
    updated_at: r.updated_at ?? null,
    updated_by: r.updated_by ?? null,
  };
}
