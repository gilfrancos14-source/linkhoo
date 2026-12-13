import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { MarketProvider } from '../../contexts/MarketContext';
import VerificationPage from './VerificationPage';
import type { GerantData, VerificationDocument, VerificationStatusResponse } from '../../lib/api';

const mocks = vi.hoisted(() => ({
  getMe: vi.fn<() => Promise<GerantData>>(),
  updateMe: vi.fn<(data: Record<string, unknown>) => Promise<GerantData>>(),
  getVerificationStatus: vi.fn<(id: string) => Promise<VerificationStatusResponse>>(),
  getDocuments: vi.fn<(id: string) => Promise<VerificationDocument[]>>(),
  addDocument: vi.fn<(id: string, data: Record<string, unknown>) => Promise<VerificationDocument>>(),
  deleteDocument: vi.fn<(id: string, docId: string) => Promise<void>>(),
  submitVerification: vi.fn<(id: string) => Promise<{ success: boolean; gerant: GerantData }>>(),
  upload: vi.fn<(file: File, bucket?: string) => Promise<{ url: string; path: string }>>(),
}));

vi.mock('../../lib/api', () => ({
  apiGerants: {
    getMe: mocks.getMe,
    updateMe: mocks.updateMe,
    getVerificationStatus: mocks.getVerificationStatus,
    getDocuments: mocks.getDocuments,
    addDocument: mocks.addDocument,
    deleteDocument: mocks.deleteDocument,
    submitVerification: mocks.submitVerification,
  },
  apiUpload: { upload: mocks.upload },
  apiReservations: { gerantPending: vi.fn().mockResolvedValue({ count: 0 }) },
  apiMessages: { gerantUnread: vi.fn().mockResolvedValue({ count: 0 }) },
}));

vi.mock('../../components/gerant/chrome/GerantPageFrame', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div className="gerant-dashboard">{children}</div>,
}));

function makeGerant(overrides: Partial<GerantData> = {}): GerantData {
  return {
    id: 'gerant-1', clerk_user_id: 'clerk_1', email: 'awa@linkehoo.com', nom: 'Kouassi', prenom: 'Awa',
    phone: '+225 07 00 00 00', address: 'Cocody, Abidjan', date_of_birth: '1995-03-12', nationality: 'Ivoirienne',
    market: 'CI', is_verified: false, verified_at: null, verification_requested_at: null,
    verification_status: 'none', verification_rejection_reason: null, verification_submitted_at: null,
    verification_reviewed_at: null, property_maps_url: null, property_lat: null, property_lng: null,
    is_premium: false, premium_expires_at: null, created_at: '2025-11-01T09:00:00.000Z', ...overrides,
  };
}

function makeStatus(overrides: Partial<VerificationStatusResponse> = {}): VerificationStatusResponse {
  return { verification_status: 'none', verification_rejection_reason: null, verification_submitted_at: null, verification_reviewed_at: null, property_maps_url: null, property_lat: null, property_lng: null, documents: [], ...overrides };
}

function makeDoc(overrides: Partial<VerificationDocument>): VerificationDocument {
  return { id: 'doc-1', gerant_id: 'gerant-1', document_type: 'national_id', file_url: 'https://storage.test/signed/id.webp', file_path: 'clerk_1/id.webp', original_filename: 'identite.jpg', mime_type: 'image/jpeg', file_size: 2048, status: 'pending', rejection_reason: null, reviewed_by: null, reviewed_at: null, created_at: '2026-01-10T09:05:00.000Z', ...overrides };
}

const allDocs = [
  makeDoc({ id: 'doc-id', document_type: 'national_id', original_filename: 'identite.jpg' }),
  makeDoc({ id: 'doc-address', document_type: 'proof_of_address', file_url: 'https://storage.test/signed/address.webp', file_path: 'clerk_1/address.webp', original_filename: 'facture.pdf', mime_type: 'application/pdf' }),
  makeDoc({ id: 'doc-selfie', document_type: 'selfie', file_url: 'https://storage.test/signed/selfie.webp', file_path: 'clerk_1/selfie.webp', original_filename: 'selfie.jpg' }),
];

function renderPage(path = '/ci/gerant/verification') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <MarketProvider>
        <VerificationPage />
      </MarketProvider>
    </MemoryRouter>,
  );
}

beforeAll(() => {
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getMe.mockResolvedValue(makeGerant());
  mocks.updateMe.mockImplementation(async (data) => makeGerant(data as Partial<GerantData>));
  mocks.getVerificationStatus.mockResolvedValue(makeStatus());
  mocks.getDocuments.mockResolvedValue([]);
  mocks.upload.mockResolvedValue({ url: 'https://storage.test/signed/new.webp', path: 'clerk_1/new.webp' });
  mocks.addDocument.mockResolvedValue(makeDoc({}));
  mocks.deleteDocument.mockResolvedValue(undefined);
  mocks.submitVerification.mockResolvedValue({ success: true, gerant: makeGerant({ verification_status: 'pending', verification_submitted_at: '2026-01-10T10:00:00.000Z' }) });
});

afterEach(() => { cleanup(); });

describe('VerificationPage', () => {
  it('affiche la page de vérification dans le chrome gérant', async () => {
    const { container } = renderPage();
    expect(container.querySelector('.gerant-dashboard')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { level: 1, name: 'Vérification' })).toBeInTheDocument();
    expect(screen.getByText(/Vérifiez votre identité/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Retour/ })).toHaveAttribute('href', '/ci/gerant');
  });

  it('affiche deux étapes et marque Documents comme étape courante quand les infos sont complètes', async () => {
    const { container } = renderPage();
    await screen.findByRole('heading', { level: 1, name: 'Vérification' });
    const stepper = container.querySelector('ol');
    expect(stepper).not.toBeNull();
    const items = within(stepper as HTMLElement).getAllByRole('listitem');
    const labels = items.map((item) => item.textContent ?? '');
    expect(labels.some((label) => label.includes('Informations personnelles'))).toBe(true);
    expect(labels.some((label) => label.includes('Documents'))).toBe(true);
    expect(stepper?.querySelector('[aria-current="step"]')).toHaveTextContent('Documents');
  });

  it('commence par les informations personnelles quand elles sont incomplètes', async () => {
    mocks.getMe.mockResolvedValue(makeGerant({ date_of_birth: null, nationality: null }));
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('heading', { name: 'Informations personnelles' });
    expect(screen.queryByLabelText("Téléverser Pièce d'identité")).toBeNull();

    fireEvent.change(screen.getByLabelText('Date de naissance'), { target: { value: '1995-03-12' } });
    await user.type(screen.getByLabelText('Nationalité'), 'Ivoirienne');
    await user.click(screen.getByRole('button', { name: /Continuer vers les documents/ }));

    await waitFor(() => expect(mocks.updateMe).toHaveBeenCalledWith(expect.objectContaining({ date_of_birth: '1995-03-12', nationality: 'Ivoirienne' })));
    expect(await screen.findByLabelText("Téléverser Pièce d'identité")).toBeInTheDocument();
  });

  it('présente les trois documents requis et leurs consignes', async () => {
    const { container } = renderPage();
    await screen.findByRole('heading', { level: 1, name: 'Vérification' });
    expect(screen.getByRole('heading', { name: "Pièce d'identité" })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Justificatif de domicile' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Photo de vous' })).toBeInTheDocument();
    expect(container.querySelectorAll('input[type="file"]')).toHaveLength(3);
    expect(screen.getAllByText('À ajouter').length).toBeGreaterThanOrEqual(3);
    expect(screen.getAllByText(/Formats acceptés : JPG, PNG, PDF/)).toHaveLength(2);
    expect(container.querySelectorAll('input[type="file"]')[2]).toHaveAttribute('accept', '.jpg,.jpeg,.png');
  });

  it("téléverse un document et l'enregistre côté API", async () => {
    renderPage();
    await screen.findByRole('heading', { level: 1, name: 'Vérification' });
    const file = new File(['contenu'], 'identite.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByLabelText("Téléverser Pièce d'identité"), { target: { files: [file] } });
    await waitFor(() => expect(mocks.addDocument).toHaveBeenCalledTimes(1));
    expect(mocks.upload).toHaveBeenCalledWith(file, 'verification-docs');
    expect(mocks.addDocument).toHaveBeenCalledWith('gerant-1', expect.objectContaining({ document_type: 'national_id', file_path: 'clerk_1/new.webp', original_filename: 'identite.jpg', replace: false }));
    expect(await screen.findByText("« Pièce d'identité » a bien été ajouté.")).toBeInTheDocument();
  });

  it('précharge les documents existants et permet la soumission', async () => {
    mocks.getDocuments.mockResolvedValue(allDocs);
    const user = userEvent.setup();
    renderPage();
    const submit = await screen.findByRole('button', { name: /Soumettez pour vérification/ });
    expect(submit).toBeEnabled();
    await user.click(submit);
    expect(mocks.submitVerification).toHaveBeenCalledWith('gerant-1');
    expect(await screen.findByText('Votre demande a été soumise. Un administrateur va examiner vos documents.')).toBeInTheDocument();
  });

  it('bloque la soumission tant que les trois documents ne sont pas fournis', async () => {
    mocks.getDocuments.mockResolvedValue([allDocs[0]]);
    renderPage();
    expect(await screen.findByRole('button', { name: /Ajoutez les 3 documents/ })).toBeDisabled();
    expect(mocks.submitVerification).not.toHaveBeenCalled();
  });

  it("affiche une erreur si le téléversement échoue", async () => {
    mocks.addDocument.mockRejectedValue(new Error('Envoi impossible'));
    renderPage();
    await screen.findByRole('heading', { level: 1, name: 'Vérification' });
    const file = new File(['contenu'], 'identite.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByLabelText("Téléverser Pièce d'identité"), { target: { files: [file] } });
    expect(await screen.findByText('Envoi impossible')).toBeInTheDocument();
  });

  it('désactive le formulaire pendant une demande en cours', async () => {
    mocks.getMe.mockResolvedValue(makeGerant({ verification_status: 'pending' }));
    mocks.getVerificationStatus.mockResolvedValue(makeStatus({ verification_status: 'pending' }));
    mocks.getDocuments.mockResolvedValue(allDocs);
    renderPage();
    expect(await screen.findByLabelText("Téléverser Pièce d'identité")).toBeDisabled();
    expect(screen.getByRole('button', { name: /Demande en cours/ })).toBeDisabled();
  });

  it('affiche la colonne de suivi : avantages, statut et aide', async () => {
    renderPage();
    await screen.findByRole('heading', { level: 1, name: 'Vérification' });
    expect(screen.getByRole('heading', { name: 'Pourquoi cette vérification ?' })).toBeInTheDocument();
    expect(screen.getByText('Confiance des voyageurs')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Statut de vérification' })).toBeInTheDocument();
    expect(screen.getByText('Validation finale')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: "Besoin d'aide ?" })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Contacter le support/ })).toHaveAttribute('href', '/ci/gerant/messages/boite-reception');
  });

  it("adapte les liens au marché de l'URL", async () => {
    renderPage('/bj/gerant/verification');
    await screen.findByRole('heading', { level: 1, name: 'Vérification' });
    expect(screen.getByRole('link', { name: /Retour/ })).toHaveAttribute('href', '/bj/gerant');
  });
});
