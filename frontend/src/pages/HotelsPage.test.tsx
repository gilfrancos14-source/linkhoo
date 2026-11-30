import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { MarketProvider } from '../contexts/MarketContext';
import { apiRooms } from '../lib/api';
import HotelsPage from './HotelsPage';

vi.mock('../lib/api', () => ({
  apiRooms: { list: vi.fn() },
  apiDiscover: { market: vi.fn(async () => ({ market: null })) },
}));

const room = (overrides: Record<string, unknown>) => ({
  id: 'r1',
  title: 'Hôtel test',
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
  category: 'ci-hotels',
  market: 'CI',
  pays: "Côte d'Ivoire",
  ville: 'Abidjan',
  quartier: 'Cocody',
  chambres: 1,
  douches: 1,
  disponible: true,
  date_dispo: '',
  conditions: '',
  category_title: 'Hôtel',
  ...overrides,
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/hotels']}>
      <MarketProvider>
        <Routes>
          <Route path="/hotels" element={<HotelsPage />} />
        </Routes>
      </MarketProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.mocked(apiRooms.list).mockResolvedValue([
    room({ id: 'ci-1', title: 'Hôtel Abidjan' }),
    room({ id: 'ci-2', title: 'Hôtel indisponible', disponible: false }),
    room({
      id: 'bj-1',
      title: 'Hôtel Cotonou',
      market: 'BJ',
      pays: 'Bénin',
      category: 'bj-hotels',
      ville: 'Cotonou',
    }),
    room({
      id: 'ci-3',
      title: 'Appartement test',
      category: 'ci-appartements',
      category_title: 'Appartements',
    }),
  ] as never);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('HotelsPage', () => {
  it('affiche les hôtels disponibles groupés par marché', async () => {
    renderPage();

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Hôtels disponibles' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: "Côte d'Ivoire" })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Bénin' })).toBeInTheDocument();
    expect(document.querySelectorAll('.ap-card')).toHaveLength(2);
    expect(screen.getAllByRole('link', { name: 'Hôtel' }).length).toBeGreaterThan(0);
    expect(screen.queryByText('Hôtel indisponible')).not.toBeInTheDocument();
    expect(screen.queryByText('Appartement test')).not.toBeInTheDocument();
  });

  it('pointe chaque carte vers la fiche du bon marché', async () => {
    renderPage();

    const ciLink = await screen.findByRole('link', { name: /Hôtel Abidjan/ });
    expect(ciLink).toHaveAttribute('href', '/ci/chambre/ci-1');
    const bjLink = await screen.findByRole('link', { name: /Hôtel Cotonou/ });
    expect(bjLink).toHaveAttribute('href', '/bj/chambre/bj-1');
  });
});
