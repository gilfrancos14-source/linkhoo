import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiDiscover, type TopCity } from '../../lib/api';
import { AnimatedSection } from '../../lib/animations';
import LandingLocalRooms from './LandingLocalRooms';
import { useHostMarket } from '../../hooks/useHostMarket';

/**
 * Sections d'offres groupées par marché, en commençant par le marché du visiteur.
 * Pour chaque marché, on affiche les villes avec le plus d'appartements disponibles.
 */
export default function LandingCityRooms() {
  const { t } = useTranslation();
  const hostMarket = useHostMarket();
  const [cities, setCities] = useState<TopCity[]>([]);

  useEffect(() => {
    let alive = true;
    apiDiscover
      .topCities(12)
      .then((data) => {
        if (alive && Array.isArray(data?.cities)) setCities(data.cities);
      })
      .catch(() => {
        // silencieux : sans données, aucune section n'est affichée
      });
    return () => {
      alive = false;
    };
  }, []);

  const groups = useMemo(() => {
    const byMarket = new Map<string, TopCity[]>();
    for (const city of cities) {
      const list = byMarket.get(city.market) ?? [];
      list.push(city);
      byMarket.set(city.market, list);
    }
    // Ordre : marché du visiteur d'abord, puis les autres (ordre d'apparition API = par nb d'apparts)
    const entries = Array.from(byMarket.entries());
    entries.sort((a, b) => {
      const aHost = a[0] === hostMarket ? 0 : 1;
      const bHost = b[0] === hostMarket ? 0 : 1;
      return aHost - bHost;
    });
    return entries;
  }, [cities, hostMarket]);

  if (groups.length === 0) return null;

  return (
    <>
      {groups.map(([market, marketCities]) => (
        <div key={market} className="acc-market-group" aria-label={t(`markets.${market}`)}>
          <div className="acc-container" style={{ paddingTop: '1.5rem', paddingBottom: '0.25rem' }}>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-light-on-surface-variant">
              {t(`markets.${market}`)}
            </p>
          </div>
          {marketCities.map((city) => (
            <AnimatedSection key={`${city.market}-${city.ville}`}>
              <LandingLocalRooms variant="city" market={city.market} ville={city.ville} />
            </AnimatedSection>
          ))}
        </div>
      ))}
    </>
  );
}
