import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MarketCode } from '../config/markets';
import type { BannerData, TourismPartition } from '../lib/api';
import {
  EMPTY_HOME_DATA,
  homeApi,
  type HomeBannerSection,
  type HomeData,
} from './homeApi';

const BANNER_SECTIONS: HomeBannerSection[] = ['popular', 'promos', 'categories', 'events'];

function asList<T>(value: T[]): T[] {
  return Array.isArray(value) ? value : [];
}

function isBannerSection(value: unknown): value is HomeBannerSection {
  return typeof value === 'string' && BANNER_SECTIONS.includes(value as HomeBannerSection);
}

function asBanners(value: BannerData[]): BannerData[] {
  return asList(value).filter(
    (banner) =>
      banner &&
      typeof banner.id === 'string' &&
      typeof banner.img === 'string' &&
      banner.img.length > 0 &&
      isBannerSection(banner.section),
  );
}

function asTourism(value: TourismPartition): TourismPartition {
  if (!value || !Array.isArray(value.big) || !Array.isArray(value.small)) {
    return { big: [], small: [] };
  }
  return value;
}

export function useHomeData(market: MarketCode): HomeData {
  const { i18n } = useTranslation();
  // `withLang()` inclut la langue dans l'URL (donc dans la clé de cache) : en
  // relançant l'effet à chaque changement de langue, on recharge les contenus
  // de la base sans rechargement de page.
  const language = i18n.language.split('-')[0];
  const [data, setData] = useState<HomeData>(EMPTY_HOME_DATA);

  useEffect(() => {
    let alive = true;
    setData(EMPTY_HOME_DATA);

    homeApi
      .banners(market)
      .then((items) => {
        if (alive) setData((current) => ({ ...current, banners: asBanners(items) }));
      })
      .catch(() => {
        if (alive) setData((current) => ({ ...current, banners: [] }));
      });

    homeApi
      .popular(market)
      .then((items) => {
        if (alive) setData((current) => ({ ...current, popular: asList(items) }));
      })
      .catch(() => {
        if (alive) setData((current) => ({ ...current, popular: [] }));
      });

    homeApi
      .rooms(market)
      .then((items) => {
        if (alive) setData((current) => ({ ...current, rooms: asList(items) }));
      })
      .catch(() => {
        if (alive) setData((current) => ({ ...current, rooms: [] }));
      });

    homeApi
      .categories(market)
      .then((items) => {
        if (alive) setData((current) => ({ ...current, categories: asList(items) }));
      })
      .catch(() => {
        if (alive) setData((current) => ({ ...current, categories: [] }));
      });

    homeApi
      .events(market)
      .then((items) => {
        if (alive) setData((current) => ({ ...current, events: asList(items) }));
      })
      .catch(() => {
        if (alive) setData((current) => ({ ...current, events: [] }));
      });

    homeApi
      .tourism(market)
      .then((items) => {
        if (alive) setData((current) => ({ ...current, tourism: asTourism(items) }));
      })
      .catch(() => {
        if (alive) setData((current) => ({ ...current, tourism: { big: [], small: [] } }));
      });

    homeApi
      .escapades(market)
      .then((items) => {
        if (alive) setData((current) => ({ ...current, escapades: asList(items) }));
      })
      .catch(() => {
        if (alive) setData((current) => ({ ...current, escapades: [] }));
      });

    homeApi
      .reviews()
      .then((items) => {
        if (alive) setData((current) => ({ ...current, reviews: asList(items) }));
      })
      .catch(() => {
        if (alive) setData((current) => ({ ...current, reviews: [] }));
      });

    return () => {
      alive = false;
    };
  }, [market, language]);

  return data;
}
