import type { MarketCode } from '../contexts/MarketContext';
import { cachedGet, withLang } from '../lib/api';

export interface Category {
  id: string;
  title: string;
  img: string;
  alt: string;
  market: MarketCode;
}

// Modèle CI (images du seed backend) pour les marchés ouverts sans repli
// écrit à la main : ids préfixés du slug, exactement comme les catégories
// créées par `seedMarkets.ts` côté back.
const CI_MODEL: ReadonlyArray<{ key: string; title: string; img: string; alt: string }> = [
  { key: 'chambres-moins-cheres', title: 'Chambres moins chères', img: '/images/pexels-fotoaibe-1571460.webp', alt: 'Chambres abordables' },
  { key: 'chambres-premium', title: 'Chambres premium', img: '/images/pexels-artbovich-6782567.webp', alt: 'Chambres premium' },
  { key: 'appartements', title: 'Appartements', img: '/images/pexels-artbovich-7214173.webp', alt: 'Appartements' },
  { key: 'hotels', title: 'Hôtel', img: '/images/pexels-artbovich-7045712.webp', alt: "Chambres d'hôtel" },
];

function modelCategories(market: MarketCode): Category[] {
  const slug = market.toLowerCase();
  return CI_MODEL.map((c) => ({
    id: `${slug}-${c.key}`,
    title: c.title,
    img: c.img,
    alt: c.alt,
    market,
  }));
}

const FALLBACK_CATEGORIES: Record<MarketCode, Category[]> = {
  CI: [
    { id: 'ci-chambres-moins-chères', title: 'Chambres moins chères', img: '/images/pexels-artbovich-6283961.webp', alt: 'Chambres abordables', market: 'CI' },
    { id: 'ci-chambres-premium', title: 'Chambres premium', img: '/images/pexels-artbovich-6315808.webp', alt: 'Chambres premium', market: 'CI' },
    { id: 'ci-appartements', title: 'Appartements', img: '/images/pexels-artbovich-6782567.webp', alt: 'Appartements', market: 'CI' },
    { id: 'ci-hotel', title: 'Hôtel', img: '/images/pexels-artbovich-5998117.webp', alt: "Chambres d'hôtel", market: 'CI' },
  ],
  BJ: modelCategories('BJ'),
  SN: modelCategories('SN'),
  TG: modelCategories('TG'),
  CM: modelCategories('CM'),
  BF: modelCategories('BF'),
  CG: modelCategories('CG'),
  GA: modelCategories('GA'),
  GN: modelCategories('GN'),
  ML: modelCategories('ML'),
  NE: modelCategories('NE'),
  CD: modelCategories('CD'),
};

export async function fetchCategoriesByMarket(market: MarketCode): Promise<Category[]> {
  try {
    const data = await cachedGet<Category[]>(withLang(`/public/categories?market=${market}`));
    if (Array.isArray(data) && data.length > 0) return data;
    return FALLBACK_CATEGORIES[market] ?? [];
  } catch {
    return FALLBACK_CATEGORIES[market] ?? [];
  }
}
