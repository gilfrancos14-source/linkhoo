import type { HeaderItem } from '../components/landing/LandingHeader';

/**
 * Liens de la barre de navigation de la landing racine, partagés avec les
 * pages « Appartements » et « Hôtels » pour garder la même navigation partout.
 */
export const LANDING_NAV_ITEMS: readonly HeaderItem[] = [
  { label: 'Accueil', labelKey: 'navigation.home', href: '/' },
  { label: 'Appartement', href: '/appartements', mobile: true },
  { label: 'Hôtel', href: '/hotels', mobile: true },
  { label: 'Taxi', labelKey: 'navigation.taxi', href: '/taxi', mobile: true },
  { label: 'Contact', labelKey: 'navigation.contact', href: '/contact' },
];
