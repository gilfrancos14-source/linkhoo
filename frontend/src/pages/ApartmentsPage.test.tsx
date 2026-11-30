import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { MarketProvider } from '../contexts/MarketContext';
import { apiRooms } from '../lib/api';
import ApartmentsPage from './ApartmentsPage';

vi.mock('../lib/api', () => ({
  apiRooms: { list: vi.fn() },
  apiDiscover: { market: vi.fn(async () => ({ market: null })) },
}));

const room = (overrides: Record<string, unknown>) => ({
  id: 'r1',
  title: 'Appartement test',
  subtitle: '',
  info: '',
  price: '50 000',
  price_num: 50000,
  price_unit: '/ nuit',
  img: '/photo.jpg',
  alt: '',
  images: [],
  description: '',
  capacity: '',
  category: 'ci-appartements',
  market: 'CI',
  pays: "Côte d'Ivoire",
  ville: 'Abidjan',
  quartier: 'Cocody',
  chambres: 1,
  douches: 1,
  disponible: true,
  date_dispo: '',
  conditions: '',
  category_title: 'Appartements',
  ...overrides,
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/appartements']}>
      <MarketProvider>
        <Routes>
          <Route path="/appartements" element={<ApartmentsPage />} />
        </Routes>
      </MarketProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.mocked(apiRooms.list).mockResolvedValue([
    room({ id: 'ci-1', title: 'Appartement Abidjan' }),
    room({ id: 'ci-2', title: 'Appartement indisponible', disponible: false }),
    room({
      id: 'bj-1',
      title: 'Appartement Cotonou',
      market: 'BJ',
      pays: 'Bénin',
      category: 'bj-appartements',
      ville: 'Cotonou',
    }),
    room({
      id: 'ci-3',
      title: 'Hôtel test',
      category: 'ci-hotels',
      category_title: 'Hôtel',
    }),
  ] as never);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('ApartmentsPage', () => {
  it('affiche les appartements disponibles groupés par marché', async () => {
    renderPage();

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Appartements disponibles' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: "Côte d'Ivoire" })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Bénin' })).toBeInTheDocument();
    expect(document.querySelectorAll('.ap-card')).toHaveLength(2);
    expect(screen.getAllByRole('link', { name: 'Appartement' }).length).toBeGreaterThan(0);
    expect(screen.queryByText('Appartement indisponible')).not.toBeInTheDocument();
    expect(screen.queryByText('Hôtel test')).not.toBeInTheDocument();
  });

  it('pointe chaque carte vers la fiche du bon marché', async () => {
    renderPage();

    const ciLink = await screen.findByRole('link', { name: /Appartement Abidjan/ });
    expect(ciLink).toHaveAttribute('href', '/ci/chambre/ci-1');
    const bjLink = await screen.findByRole('link', { name: /Appartement Cotonou/ });
    expect(bjLink).toHaveAttribute('href', '/bj/chambre/bj-1');
  });
});
