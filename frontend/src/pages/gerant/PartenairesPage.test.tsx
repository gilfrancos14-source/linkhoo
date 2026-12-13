import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { MarketProvider } from '../../contexts/MarketContext';
import PartenairesPage from './PartenairesPage';
import type { GerantData, Partner } from '../../lib/api';
import type { Room } from '../../data/rooms';

const mocks = vi.hoisted(() => ({
  getMe: vi.fn<() => Promise<GerantData>>(),
  gerantUnread: vi.fn<() => Promise<{ count: number }>>(),
  listPartners: vi.fn<() => Promise<Partner[]>>(),
  createPartner: vi.fn<(input: unknown) => Promise<Partner>>(),
  deletePartner: vi.fn<(id: string) => Promise<void>>(),
  fetchMyRooms: vi.fn<() => Promise<Room[]>>(),
}));

vi.mock('../../lib/api', () => ({
  apiGerants: { getMe: mocks.getMe },
  apiReservations: { gerantPending: vi.fn(async () => ({ count: 0 })) },
  apiMessages: { gerantUnread: mocks.gerantUnread },
  apiPartners: {
    list: mocks.listPartners,
    create: mocks.createPartner,
    delete: mocks.deletePartner,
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

const diallo: Partner = {
  id: 'p1',
  manager_id: 'clerk_1',
  nom: 'Diallo',
  prenom: 'Amadou',
  phone: '+2250700000000',
  email: 'amadou.diallo@email.com',
  created_at: '2026-01-01T00:00:00.000Z',
};

const mensah: Partner = {
  id: 'p2',
  manager_id: 'clerk_1',
  nom: 'Mensah',
  prenom: 'Koffi',
  phone: '+2250784129000',
  email: null,
  created_at: '2026-02-01T00:00:00.000Z',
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
  mocks.listPartners.mockResolvedValue([diallo, mensah]);
  mocks.createPartner.mockResolvedValue({
    ...diallo,
    id: 'p3',
    nom: 'Traoré',
    prenom: 'Awa',
    phone: '+2250102030405',
    email: null,
  });
  mocks.deletePartner.mockResolvedValue(undefined);
  mocks.fetchMyRooms.mockResolvedValue([makeRoom('p1'), makeRoom(null)]);
});

afterEach(() => {
  cleanup();
});

describe('PartenairesPage', () => {
  it('affiche les contacts chargés depuis l’API avec les compteurs', async () => {
    renderPage();

    expect(document.querySelector('.gerant-dashboard')).not.toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'Mes partenaires' })).toBeInTheDocument();

    expect(await screen.findByText('Diallo Amadou')).toBeInTheDocument();
    expect(screen.getByText('Mensah Koffi')).toBeInTheDocument();
    expect(screen.getByText('+2250700000000')).toBeInTheDocument();
    expect(screen.getByText('amadou.diallo@email.com')).toBeInTheDocument();
    expect(screen.getByText('1 chambre')).toBeInTheDocument();
    expect(screen.getByText('0 chambre')).toBeInTheDocument();

    expect(screen.getByText('Partenaires enregistrés')).toBeInTheDocument();
    expect(screen.getByText('Logements confiés')).toBeInTheDocument();
    expect(screen.getByText('2 contacts')).toBeInTheDocument();
  });

  it('filtre les contacts par nom ou par numéro', async () => {
    renderPage();

    await screen.findByText('Diallo Amadou');
    fireEvent.change(screen.getByLabelText('Rechercher un partenaire ou un numéro'), {
      target: { value: 'mensah' },
    });

    expect(screen.getByText('Mensah Koffi')).toBeInTheDocument();
    expect(screen.queryByText('Diallo Amadou')).toBeNull();
    expect(screen.getByText('1 contact')).toBeInTheDocument();
  });

  it('affiche un état vide quand la recherche ne correspond à rien', async () => {
    renderPage();

    await screen.findByText('Diallo Amadou');
    fireEvent.change(screen.getByLabelText('Rechercher un partenaire ou un numéro'), {
      target: { value: 'introuvable' },
    });

    expect(screen.getByText('Aucun contact trouvé')).toBeInTheDocument();
    expect(screen.getByText('0 contact')).toBeInTheDocument();
  });

  it('enregistre un nouveau contact via l’API', async () => {
    renderPage();

    await screen.findByText('Diallo Amadou');
    const form = screen.getByRole('button', { name: 'Enregistrer le contact' }).closest('form');
    expect(form).not.toBeNull();

    fireEvent.change(within(form as HTMLFormElement).getByLabelText(/^Nom/), {
      target: { value: 'Traoré' },
    });
    fireEvent.change(within(form as HTMLFormElement).getByLabelText(/^Numéro privé/), {
      target: { value: '+2250102030405' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le contact' }));

    expect(await screen.findByText('Traoré Awa')).toBeInTheDocument();
    expect(mocks.createPartner).toHaveBeenCalledWith({
      nom: 'Traoré',
      prenom: undefined,
      phone: '+2250102030405',
      email: undefined,
    });
  });

  it('supprime un contact depuis le menu d’options', async () => {
    renderPage();

    await screen.findByText('Diallo Amadou');
    fireEvent.click(screen.getByRole('button', { name: 'Options du contact Diallo Amadou' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Supprimer le contact' }));

    expect(mocks.deletePartner).toHaveBeenCalledWith('p1');
    await waitFor(() => expect(screen.queryByText('Diallo Amadou')).toBeNull());
    expect(screen.getByText('1 contact')).toBeInTheDocument();
  });

  it('redirige un gérant qui n’est pas principal', async () => {
    mocks.getMe.mockResolvedValue({ ...principal, is_principal: false });
    renderPage();
    expect(await screen.findByText('Tableau de bord')).toBeInTheDocument();
  });
});
