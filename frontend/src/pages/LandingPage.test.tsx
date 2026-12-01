import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { CityRoomsResponse, TopCitiesResponse } from '../lib/api';
import { MarketProvider } from '../contexts/MarketContext';
import LandingPage from './LandingPage';

const mocks = vi.hoisted(() => ({
  featuredReviews: vi.fn(),
  cachedGet: vi.fn(),
  detectedMarket: vi.fn(async () => ({
    market: null as string | null,
    countryCode: null as string | null,
  })),
  localRooms: vi.fn(async () => ({ market: null, rooms: [] })),
  neighborRooms: vi.fn(async () => ({ market: null, rooms: [] })),
  weekendRooms: vi.fn(async () => ({ market: null, rooms: [] })),
  topCities: vi.fn<() => Promise<TopCitiesResponse>>(async () => ({ cities: [] })),
  cityRooms: vi.fn<() => Promise<CityRoomsResponse>>(async () => ({
    market: null,
    ville: '',
    rooms: [],
  })),
  banners: vi.fn(async () => []),
}));

vi.mock('../lib/api', () => ({
  apiReviews: {
    featured: mocks.featuredReviews,
  },
  apiDiscover: {
    market: mocks.detectedMarket,
    localRooms: mocks.localRooms,
    neighborRooms: mocks.neighborRooms,
    weekendRooms: mocks.weekendRooms,
    topCities: mocks.topCities,
    cityRooms: mocks.cityRooms,
  },
  apiBanners: {
    list: mocks.banners,
  },
  cachedGet: mocks.cachedGet,
}));

function review(index: number, name: string) {
  return {
    id: `review-${index}`,
    client_name: name,
    note_appartement: 4,
    commentaire: 'Un séjour très agréable.',
    created_at: '2026-01-10',
    room: { title: 'Studio', ville: 'Abidjan', market: 'CI' },
    room_avg: 4.8,
  };
}

const REVIEWS = [
  review(1, 'Adama Diallo'),
  review(2, 'Mariama Koné'),
  review(3, 'Brice Tchibozo'),
  review(4, 'Fatou Diop'),
  review(5, 'Issa Lamine'),
  review(6, 'Sophie Laurent'),
];

function renderLanding() {
  return render(
    <MemoryRouter>
      <MarketProvider>
        <LandingPage />
      </MarketProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.cachedGet.mockResolvedValue([]);
  mocks.featuredReviews.mockResolvedValue(REVIEWS);
  mocks.detectedMarket.mockResolvedValue({ market: null, countryCode: null });
});

afterEach(() => {
  cleanup();
});

describe('LandingPage — maquette accueil', () => {
  it('affiche l’espace publicitaire du hero sous forme de cercle', () => {
    renderLanding();

    const ads = document.querySelectorAll('.partner-banners');
    expect(ads.length).toBeGreaterThanOrEqual(2);
    expect(ads[0]?.className).not.toMatch(/partner-banners--/);
  });

  it('place le bandeau publicitaire horizontal juste avant les drapeaux des marchés', () => {
    renderLanding();

    const mobileAd = document.querySelector('.partner-banners--mobile');
    const countries = document.querySelector('.acc-countries-section');
    expect(mobileAd).not.toBeNull();
    expect(countries).not.toBeNull();
    expect(mobileAd?.parentElement?.className).toContain('lg:hidden');
    expect(mobileAd?.parentElement?.className).not.toContain('acc-container');
    expect(
      mobileAd!.compareDocumentPosition(countries as Node) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("affiche l'en-tête et le hero sans bandeau hors ligne quand la connexion est disponible", async () => {
    renderLanding();

    expect(
      screen.queryByText(
        'Vous êtes actuellement hors ligne. Certaines fonctionnalités peuvent être limitées.',
      ),
    ).not.toBeInTheDocument();
    expect(screen.getAllByText('Linkehoo').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('link', { name: 'Accueil' }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('link', { name: 'Appartement' })[0]).toHaveAttribute(
      'href',
      '/appartements',
    );
    expect(screen.getAllByRole('link', { name: 'Hôtel' })[0]).toHaveAttribute(
      'href',
      '/hotels',
    );
    expect(screen.getAllByRole('link', { name: 'Contact' }).length).toBeGreaterThan(0);
    expect(
      within(screen.getByRole('banner')).queryByRole('button', { name: 'Rechercher' }),
    ).toBeNull();

    const menuButton = within(screen.getByRole('banner')).getByRole('button', { name: 'Menu' });
    expect(menuButton).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(menuButton);
    expect(menuButton).toHaveAttribute('aria-expanded', 'true');
    expect(within(screen.getByRole('banner')).getByRole('menu')).toBeInTheDocument();
    expect(within(screen.getByRole('banner')).getByText('Langue')).toBeInTheDocument();
    expect(document.querySelector('.acc-user-menu__langue .language-globe-btn')).not.toBeNull();
    expect(
      within(screen.getByRole('banner')).getByRole('menuitem', { name: 'Devenir hôte' }),
    ).toHaveAttribute('href', '/ci/inscription/gerant');

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      "La location directe en Afrique de l'Ouest",
    );
    expect(screen.getByText('Mot-clé')).toBeInTheDocument();
    expect(screen.getByText('Catégorie')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: /Pays/ })).toBeInTheDocument();
  }, 20000);

  it('envoie « Devenir hôte » vers le marché détecté, pas toujours vers /ci', async () => {
    mocks.detectedMarket.mockResolvedValue({ market: 'SN', countryCode: 'SN' });

    renderLanding();

    const menuButton = within(screen.getByRole('banner')).getByRole('button', {
      name: 'Menu',
    });
    fireEvent.click(menuButton);

    await waitFor(() => {
      expect(
        within(screen.getByRole('banner')).getByRole('menuitem', {
          name: 'Devenir hôte',
        }),
      ).toHaveAttribute('href', '/sn/inscription/gerant');
    });
    expect(
      within(screen.getByRole('contentinfo')).getByRole('link', {
        name: 'Devenir hôte',
      }),
    ).toHaveAttribute('href', '/sn/inscription/gerant');
  });

  it('rend le logo du pied de page cliquable vers l’accueil', () => {
    renderLanding();

    expect(
      within(screen.getByRole('contentinfo')).getByRole('link', {
        name: "Linkehoo — retour à l'accueil",
      }),
    ).toHaveAttribute('href', '/');
  });

  it("n'aucun pays sélectionné par défaut", () => {
    renderLanding();

    expect(screen.getByRole('combobox', { name: /Pays/ })).toHaveValue('');
    expect(document.querySelector('.acc-country-card--active')).toBeNull();
    expect(document.querySelector('.acc-country-continue')).toBeNull();
  });

  it('affiche les 12 drapeaux qui mènent directement à la page du marché', () => {
    renderLanding();

    expect(screen.getByRole('heading', { level: 2, name: 'Choisissez un Pays' })).toBeInTheDocument();
    const countryGrid = document.querySelector('.acc-country-grid');
    expect(countryGrid).not.toBeNull();
    const links = within(countryGrid as HTMLElement).getAllByRole('link');
    expect(links).toHaveLength(12);
    expect(screen.getByRole('link', { name: /Continuer vers Sénégal/ })).toHaveAttribute('href', '/sn');
    expect(screen.getByRole('link', { name: /Continuer vers Côte d'Ivoire/ })).toHaveAttribute('href', '/ci');
  }, 20000);

  it('affiche le carrousel et les six avis', async () => {
    renderLanding();

    expect(
      screen.getByRole('heading', { level: 2, name: 'Des séjours inoubliables vous attendent' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Explorer maintenant' })).toBeInTheDocument();

    expect(await screen.findByText('Adama Diallo')).toBeInTheDocument();
    const reviews = document.querySelector('.acc-reviews__grid');
    expect(reviews).not.toBeNull();
    expect(within(reviews as HTMLElement).getAllByRole('article')).toHaveLength(6);
    expect(screen.getByText('Sophie Laurent')).toBeInTheDocument();
  }, 20000);

  it('masque les sections sans données API', async () => {
    mocks.featuredReviews.mockResolvedValue([]);

    renderLanding();

    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Nos utilisateurs en parlent' })).toBeNull();
    });
  }, 20000);

  it('conserve le footer sombre et le copyright', () => {
    renderLanding();

    expect(screen.queryByText('Revue de presse')).toBeNull();
    expect(screen.getByText('Application mobile')).toBeInTheDocument();
    expect(screen.getByText('Newsletter')).toBeInTheDocument();
    expect(screen.getByText('© 2025 Linkehoo. Tous droits réservés.')).toBeInTheDocument();
  }, 20000);

  it('place les drapeaux des marchés juste avant la section Découvrez l’Afrique', () => {
    renderLanding();

    const countries = document.querySelector('.acc-countries-section');
    const slider = document.querySelector('.acc-slider');
    expect(countries).not.toBeNull();
    expect(slider).not.toBeNull();
    expect(countries?.parentElement?.nextElementSibling).toBe(slider?.parentElement);
  });

  it('affiche une section d’offres pour chaque ville la plus fournie', async () => {
    mocks.topCities.mockResolvedValueOnce({
      cities: [{ market: 'BJ', ville: 'Cotonou', count: 2 }],
    });
    mocks.cityRooms.mockResolvedValueOnce({
      market: 'BJ',
      ville: 'Cotonou',
      rooms: [
        {
          id: 'r1',
          title: 'Studio Cotonou',
          subtitle: 'Centre-ville',
          info: '1 ch.',
          price: '25 000',
          price_num: 25000,
          price_unit: '/ mois',
          img: '/images/studio.webp',
          alt: 'Studio Cotonou',
          images: ['/images/studio.webp'],
          description: 'Studio lumineux',
          category: 'studio',
          market: 'BJ',
          pays: 'Bénin',
          ville: 'Cotonou',
          quartier: 'Centre-ville',
          chambres: 1,
          douches: 1,
          disponible: true,
          date_dispo: '',
          conditions: 'Caution 1 mois',
          is_popular: false,
        },
      ],
    });

    renderLanding();

    expect(
      await screen.findByText(/Logements disponibles · Cotonou/),
    ).toBeInTheDocument();
    expect(document.querySelector('.acc-local--city')).not.toBeNull();
  });
});
