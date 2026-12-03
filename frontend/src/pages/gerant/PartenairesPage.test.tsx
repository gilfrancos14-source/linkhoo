import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { MarketProvider } from '../../contexts/MarketContext';
import PartenairesPage from './PartenairesPage';
import type { GerantData, Partner } from '../../lib/api';
import type { Room } from '../../data/rooms';

const mocks = vi.hoisted(() => ({
  getMe: vi.fn<() => Promise<GerantData>>(),
  gerantUnread: vi.fn<() => Promise<{ count: number }>>(),
  listPartners: vi.fn<() => Promise<Partner[]>>(),
  fetchMyRooms: vi.fn<() => Promise<Room[]>>(),
}));

vi.mock('../../lib/api', () => ({
  apiGerants: { getMe: mocks.getMe },
  apiReservations: { gerantPending: vi.fn(async () => ({ count: 0 })) },
  apiMessages: { gerantUnread: mocks.gerantUnread },
  apiPartners: {
    list: mocks.listPartners,
    create: vi.fn(),
    delete: vi.fn(async () => undefined),
  },
}));

vi.mock('../../data/rooms', () => ({
  fetchMyRooms: mocks.fetchMyRooms,
}));

const principal: GerantData = {
  id: 'g1',
  clerk_user_id: 'clerk_1',
  email: 'principal@linkehoo.com',
  nom: 'Mensah',
  prenom: 'Koffi',
  phone: null,
  market: 'CI',
  is_principal: true,
  is_verified: true,
  verified_at: null,
  verification_requested_at: null,
  verification_status: 'approved',
  verification_rejection_reason: null,
  verification_submitted_at: null,
  verification_reviewed_at: null,
  property_maps_url: null,
  property_lat: null,
  property_lng: null,
  is_premium: false,
  premium_expires_at: null,
  created_at: '2025-01-01T00:00:00.000Z',
};

const partner: Partner = {
  id: 'p1',
  manager_id: 'clerk_1',
  nom: 'Diallo',
  prenom: 'Amadou',
  phone: '+2250700000000',
  email: null,
  created_at: '2026-01-01T00:00:00.000Z',
};

function makeRoom(partnerId: string | null): Room {
  return {
    id: `room-${partnerId ?? 'none'}`,
    title: 'Appartement',
    subtitle: '',
    info: '',
    price: '50000',
    priceNum: 50000,
    priceUnit: '/ mois',
    img: '',
    alt: '',
    images: [],
    description: '',
    category: 'appartement',
    market: 'CI',
    pays: "Côte d'Ivoire",
    ville: 'Abidjan',
    quartier: 'Cocody',
    chambres: 2,
    douches: 1,
    disponible: true,
    dateDispo: '',
    conditions: '',
    partnerId,
  };
}

function renderPage(entry = '/ci/gerant/partenaires') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <MarketProvider>
        <Routes>
          <Route path="/:market/gerant/partenaires" element={<PartenairesPage />} />
          <Route path="/:market/gerant" element={<p>Tableau de bord</p>} />
        </Routes>
      </MarketProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getMe.mockResolvedValue(principal);
  mocks.gerantUnread.mockResolvedValue({ count: 0 });
  mocks.listPartners.mockResolvedValue([partner]);
  mocks.fetchMyRooms.mockResolvedValue([makeRoom('p1'), makeRoom(null)]);
});

afterEach(() => {
  cleanup();
});

describe('PartenairesPage', () => {
  it('utilise la même coquille et le même style que les autres pages gérant', async () => {
    renderPage();
    expect(document.querySelector('.gerant-maq2')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Mes partenaires' })).toBeInTheDocument();
    expect(await screen.findByText('Diallo Amadou')).toBeInTheDocument();
    expect(screen.getByText('+2250700000000')).toBeInTheDocument();
    expect(screen.getByText('1 logement')).toBeInTheDocument();
    expect(screen.getByText('Partenaires enregistrés')).toBeInTheDocument();
    expect(screen.getByText('Logements confiés')).toBeInTheDocument();
  });

  it('redirige un gérant qui n’est pas principal', async () => {
    mocks.getMe.mockResolvedValue({ ...principal, is_principal: false });
    renderPage();
    expect(await screen.findByText('Tableau de bord')).toBeInTheDocument();
  });
});
