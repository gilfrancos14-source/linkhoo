import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { MarketProvider } from '../../contexts/MarketContext';
import type { GerantData } from '../../lib/api';
import PremiumPage from './PremiumPage';

const mocks = vi.hoisted(() => ({
  initiate: vi.fn(),
  redirectTo: vi.fn(),
  userId: 'user-1' as string | null,
  gerant: null as GerantData | null,
}));

vi.mock('@clerk/clerk-react', () => ({
  useAuth: () => ({ userId: mocks.userId }),
}));

vi.mock('../../hooks/useGerantChrome', () => ({
  useGerantChrome: () => ({
    gerant: mocks.gerant,
    reservationsCount: 3,
    messagesUnread: 2,
    displayName: 'Koffi Mensah',
    initials: 'KM',
  }),
}));

vi.mock('../../components/gerant/chrome/GerantPageFrame', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div className="gerant-dashboard">{children}</div>,
}));

vi.mock('../../lib/api', () => ({
  apiPremium: { initiate: mocks.initiate },
  apiReservations: { gerantPending: vi.fn(async () => ({ count: 0 })) },
  apiMessages: { gerantUnread: vi.fn(async () => ({ count: 0 })) },
}));

vi.mock('../../lib/navigation', () => ({
  redirectTo: mocks.redirectTo,
}));

function makeGerant(overrides: Partial<GerantData> = {}): GerantData {
  return {
    id: 'gerant-1', clerk_user_id: 'user-1', email: 'koffi@example.com', nom: 'Mensah', prenom: 'Koffi',
    phone: null, address: null, date_of_birth: null, nationality: null, market: 'CI', is_verified: false,
    verified_at: null, verification_requested_at: null, verification_status: 'none', verification_rejection_reason: null,
    verification_submitted_at: null, verification_reviewed_at: null, property_maps_url: null, property_lat: null,
    property_lng: null, is_premium: false, premium_expires_at: null, created_at: '2026-01-01T00:00:00.000Z', ...overrides,
  };
}

function renderPremium(entry = '/ci/premium') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <MarketProvider>
        <Routes>
          <Route path="/:market/premium" element={<PremiumPage />} />
        </Routes>
      </MarketProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mocks.initiate.mockReset();
  mocks.redirectTo.mockReset();
  mocks.userId = 'user-1';
  mocks.gerant = makeGerant();
  mocks.initiate.mockResolvedValue({ reference: 'PAY-2026-ABC123', checkout_url: 'https://checkout.pawapay.io/pay-1' });
});

afterEach(() => { cleanup(); });

describe('PremiumPage', () => {
  it("affiche l'en-tête et le texte principal", () => {
    renderPremium();
    expect(screen.getByRole('heading', { level: 1, name: /Abonnez-vous au Premium/ })).toBeInTheDocument();
    expect(screen.getByText('Boostez la visibilité de vos chambres et attirez plus de voyageurs')).toBeInTheDocument();
    expect(screen.getByText('Votre hébergement mérite d’être vu !')).toBeInTheDocument();
    expect(screen.getByText('OFFRE PREMIUM')).toBeInTheDocument();
  });

  it('affiche les trois offres avec leurs tarifs', () => {
    renderPremium();
    expect(screen.getByRole('heading', { name: 'Mensuel' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Trimestriel' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Annuel' })).toBeInTheDocument();
    expect(screen.getByText('15 000')).toBeInTheDocument();
    expect(screen.getByText('40 000')).toBeInTheDocument();
    expect(screen.getByText('150 000')).toBeInTheDocument();
    expect(screen.getByText('Le plus populaire')).toBeInTheDocument();
  });

  it('affiche les avantages et la mention 1 mois offert', () => {
    renderPremium();
    expect(screen.getAllByText('Badge Premium sur vos annonces').length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText('1 mois offert')).toBeInTheDocument();
  });

  it('affiche le plan courant gratuit', () => {
    renderPremium();
    expect(screen.getByText(/Actuellement\s*:/)).toBeInTheDocument();
    expect(screen.getByText(/Plan Gratuit/)).toBeInTheDocument();
  });

  it("affiche le plan Premium quand l'abonnement est actif", () => {
    mocks.gerant = makeGerant({ is_premium: true, premium_expires_at: '2027-03-15T00:00:00.000Z' });
    renderPremium();
    expect(screen.getByText(/Plan Premium/)).toBeInTheDocument();
  });

  it('initie le paiement pour le marché CI', async () => {
    const user = userEvent.setup();
    renderPremium('/ci/premium');
    await user.click(screen.getAllByRole('button', { name: 'Choisir cette formule' })[0]);
    expect(mocks.initiate).toHaveBeenCalledWith('CI', 'monthly');
  });

  it("transmet le marché BJ déduit de l'URL", async () => {
    const user = userEvent.setup();
    renderPremium('/bj/premium');
    await user.click(screen.getAllByRole('button', { name: 'Choisir cette formule' })[0]);
    expect(mocks.initiate).toHaveBeenCalledWith('BJ', 'monthly');
  });

  it('envoie la formule trimestrielle', async () => {
    const user = userEvent.setup();
    renderPremium();
    await user.click(screen.getAllByRole('button', { name: 'Choisir cette formule' })[1]);
    expect(mocks.initiate).toHaveBeenCalledWith('CI', 'quarterly');
  });

  it('envoie la formule annuelle', async () => {
    const user = userEvent.setup();
    renderPremium();
    await user.click(screen.getAllByRole('button', { name: 'Choisir cette formule' })[2]);
    expect(mocks.initiate).toHaveBeenCalledWith('CI', 'yearly');
  });

  it('utilise checkout_url fourni par pawaPay', async () => {
    mocks.initiate.mockResolvedValue({ reference: 'PAY-2026-ABC123', checkout_url: 'https://checkout.pawapay.io/pay-1' });
    const user = userEvent.setup();
    renderPremium();
    await user.click(screen.getAllByRole('button', { name: 'Choisir cette formule' })[0]);
    expect(mocks.redirectTo).toHaveBeenCalledWith('https://checkout.pawapay.io/pay-1');
  });

  it('signale une réponse sans URL de paiement', async () => {
    mocks.initiate.mockResolvedValue({ reference: 'PAY-2026-ABC123' });
    const user = userEvent.setup();
    renderPremium();
    await user.click(screen.getAllByRole('button', { name: 'Choisir cette formule' })[0]);
    expect(await screen.findByRole('alert')).toHaveTextContent('URL de paiement indisponible');
  });
});
