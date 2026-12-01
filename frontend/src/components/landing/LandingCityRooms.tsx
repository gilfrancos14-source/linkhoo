import { useEffect, useState } from 'react';
import { apiDiscover, type TopCity } from '../../lib/api';
import { AnimatedSection } from '../../lib/animations';
import LandingLocalRooms from './LandingLocalRooms';

/**
 * Une section d'offres par ville la plus fournie en logements disponibles,
 * tous marchés confondus. Les villes viennent de l'API (pas de liste codée) :
 * le back-office peut publier de nouvelles annonces sans toucher à la landing.
 */
export default function LandingCityRooms() {
  const [cities, setCities] = useState<TopCity[]>([]);

  useEffect(() => {
    let alive = true;
    apiDiscover
      .topCities(8)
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

  if (cities.length === 0) return null;

  return (
    <>
      {cities.map((city) => (
        <AnimatedSection key={`${city.market}-${city.ville}`}>
          <LandingLocalRooms variant="city" market={city.market} ville={city.ville} />
        </AnimatedSection>
      ))}
    </>
  );
}
