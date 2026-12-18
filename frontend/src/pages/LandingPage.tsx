import { useState } from 'react';
import LandingBackToTop from '../components/landing/LandingBackToTop';
import LandingCityRooms from '../components/landing/LandingCityRooms';
import LandingCountries from '../components/landing/LandingCountries';
import LandingFooter from '../components/landing/LandingFooter';
import LandingHeader from '../components/landing/LandingHeader';
import { LANDING_NAV_ITEMS } from '../hooks/useLandingNavItems';
import LandingHero from '../components/landing/LandingHero';
import LandingLocalRooms from '../components/landing/LandingLocalRooms';
import PartnerBanners from '../components/landing/PartnerBanners';
import LandingReviews from '../components/landing/LandingReviews';
import LandingSlider from '../components/landing/LandingSlider';
import LandingTopBar from '../components/landing/LandingTopBar';
import type { Country } from '../components/landing/data';
import { useHostMarket } from '../hooks/useHostMarket';
import { AnimatedSection } from '../lib/animations.tsx';

export default function LandingPage() {
  // Aucun pays pré-sélectionné pour la recherche : le visiteur choisit
  // explicitement son marché depuis le hero, l'en-tête ou « Où louer ? ».
  const [country, setCountry] = useState<Country | null>(null);
  // En revanche, « Devenir hôte » part du marché détecté (IP du visiteur).
  const hostMarket = useHostMarket();
  const marketSlug = hostMarket.toLowerCase();

  return (
    <div className="landing">
      <LandingTopBar />
      <LandingHeader
        items={LANDING_NAV_ITEMS}
        showActions={false}
        showSearch={false}
        showMenu
        hostLink={`/${marketSlug}/inscription/gerant`}
      />
      <main>
        <LandingHero country={country} onCountryChange={setCountry} />
        {/* Villes avec le plus d'appartements (toutes marchAcs) */}
        <LandingCityRooms />
        {/* Puis les offres les plus proches du visiteur */}
        <AnimatedSection>
          <LandingLocalRooms />
        </AnimatedSection>
        <AnimatedSection>
          <LandingLocalRooms variant="neighbor" />
        </AnimatedSection>
        <AnimatedSection>
          <LandingLocalRooms variant="weekend" />
        </AnimatedSection>
        <div className="partner-banners-wrapper lg:hidden">
          <PartnerBanners market={country?.code} />
        </div>
        <AnimatedSection>
          <LandingCountries country={country} onCountryChange={setCountry} />
        </AnimatedSection>
        <AnimatedSection>
          <LandingSlider />
        </AnimatedSection>
        <AnimatedSection>
          <LandingReviews />
        </AnimatedSection>
      </main>
      <LandingFooter />
      <LandingBackToTop />
    </div>
  );
}
