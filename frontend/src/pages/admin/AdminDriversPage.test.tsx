import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AdminDriversPage from './AdminDriversPage';
import type { AdminDriver, AdminDriverDocument } from '../../lib/adminApi';

const mocks = vi.hoisted(() => ({
  getPendingDrivers: vi.fn<() => Promise<AdminDriver[]>>(),
  getDriverDocuments: vi.fn<
    () => Promise<{ driver: AdminDriver; documents: AdminDriverDocument[] }>
  >(),
  reviewDriverDocument: vi.fn<
    (
      driverId: string,
      docId: string,
      status: 'approved' | 'rejected',
      rejectionReason?: string,
    ) => Promise<AdminDriverDocument>
  >(),
  approveDriver: vi.fn<(driverId: string) => Promise<{ message: string; driver: AdminDriver }>>(),
  rejectDriver: vi.fn<(driverId: string, rejectionReason: string) => Promise<{ message: string; driver: AdminDriver }>>(),
  suspendDriver: vi.fn<(driverId: string) => Promise<{ message: string; driver: AdminDriver }>>(),
  reactivateDriver: vi.fn<(driverId: string) => Promise<{ message: string; driver: AdminDriver }>>(),
}));

vi.mock('../../lib/adminApi', () => ({
  apiAdmin: {
    getPendingDrivers: mocks.getPendingDrivers,
    getDriverDocuments: mocks.getDriverDocuments,
    reviewDriverDocument: mocks.reviewDriverDocument,
    approveDriver: mocks.approveDriver,
    rejectDriver: mocks.rejectDriver,
    suspendDriver: mocks.suspendDriver,
    reactivateDriver: mocks.reactivateDriver,
  },
}));

function makeDriver(overrides: Partial<AdminDriver> = {}): AdminDriver {
  return {
    id: 'd-1',
    first_name: 'Koffi',
    last_name: 'Mensah',
    email: 'koffi.mensah@linkehoo.com',
    phone_number: '+225070102030',
    address: 'Cocody, Abidjan',
    status: 'pending_verification',
    current_step: 'step_3',
    is_available: false,
    is_online: false,
    last_location: null,
    created_at: '2026-01-10T09:00:00.000Z',
    updated_at: '2026-01-10T09:00:00.000Z',
    total_documents: 2,
    approved_documents: 1,
    rejected_documents: 0,
    ...overrides,
  };
}

const docFacePending: AdminDriverDocument = {
  id: 'doc-1',
  driver_id: 'd-1',
  type: 'face_photo',
  file_path: 'drivers/d-1/face.webp',
  status: 'pending',
  rejection_reason: null,
  reviewed_by: null,
  reviewed_at: null,
  created_at: '2026-01-10T09:00:00.000Z',
  signedUrl: '/api/media/verification-docs/d-1/face.webp?signed=true',
};

const docLicensePending: AdminDriverDocument = {
  ...docFacePending,
  id: 'doc-2',
  type: 'driver_license',
};

const verifiedDriver: AdminDriver = {
  ...makeDriver(),
  status: 'verified',
  approved_documents: 2,
};

const pendingDrivers: AdminDriver[] = [
  makeDriver(),
  makeDriver({
    id: 'd-2',
    first_name: 'Awa',
    last_name: 'Diallo',
    email: 'awa.diallo@linkehoo.com',
    phone_number: '+225010203040',
    created_at: '2025-12-01T00:00:00.000Z',
    updated_at: '2025-12-01T00:00:00.000Z',
    total_documents: 0,
    approved_documents: 0,
    rejected_documents: 0,
  }),
];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getPendingDrivers.mockResolvedValue(pendingDrivers);
  mocks.getDriverDocuments.mockResolvedValue({
    driver: makeDriver(),
    documents: [docFacePending, docLicensePending],
  });
  mocks.reviewDriverDocument.mockImplementation(
    async (_driverId: string, docId: string, status: 'approved' | 'rejected') => ({
      ...(docId === 'doc-1' ? docFacePending : docLicensePending),
      status,
    }),
  );
  mocks.approveDriver.mockResolvedValue({ message: 'Chauffeur validé avec succès', driver: verifiedDriver });
  mocks.rejectDriver.mockResolvedValue({
    message: 'Chauffeur rejeté avec succès',
    driver: { ...makeDriver(), status: 'suspended' },
  });
});

afterEach(() => {
  cleanup();
});

describe('AdminDriversPage', () => {
  it("affiche l'état de chargement tant que la liste n'est pas résolue", () => {
    mocks.getPendingDrivers.mockImplementation(() => new Promise<AdminDriver[]>(() => {}));

    render(<AdminDriversPage />);

    expect(screen.getByRole('heading', { level: 1, name: 'Chauffeurs' })).toBeInTheDocument();
    expect(screen.getByText('Chargement...')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it("affiche l'erreur quand la liste des chauffeurs ne peut pas être chargée", async () => {
    mocks.getPendingDrivers.mockRejectedValue(new Error('réseau coupé'));

    render(<AdminDriversPage />);

    expect(
      await screen.findByText('Impossible de charger la liste des chauffeurs.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('affiche l’état vide quand aucun chauffeur n’est en attente', async () => {
    mocks.getPendingDrivers.mockResolvedValue([]);

    render(<AdminDriversPage />);

    expect(
      await screen.findByText('Aucun chauffeur en attente de vérification.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('affiche une ligne par chauffeur avec son identité, ses documents et son statut', async () => {
    render(<AdminDriversPage />);

    const scope = within(await screen.findByRole('table'));
    expect(scope.getByText('Koffi Mensah')).toBeInTheDocument();
    expect(scope.getByText('koffi.mensah@linkehoo.com')).toBeInTheDocument();
    expect(scope.getByText('+225070102030')).toBeInTheDocument();
    // Deux chauffeurs en attente : un badge de statut par ligne du tableau.
    expect(scope.getAllByText('En attente')).toHaveLength(2);
    expect(scope.getAllByText(/documents approuvés/)).toHaveLength(2);
    expect(scope.getAllByRole('row')).toHaveLength(3);
  });

  it('filtre les chauffeurs par recherche sans rappeler l’API', async () => {
    const user = userEvent.setup({ delay: null, pointerEventsCheck: 0 });
    render(<AdminDriversPage />);

    const input = screen.getByPlaceholderText('Rechercher un chauffeur...');
    const scope = within(await screen.findByRole('table'));

    await user.type(input, 'Koffi');

    expect(scope.getByText('Koffi Mensah')).toBeInTheDocument();
    expect(scope.queryByText('Awa Diallo')).not.toBeInTheDocument();

    await user.clear(input);
    await user.type(input, 'Diallo');

    await waitFor(() => expect(scope.getByText('Awa Diallo')).toBeInTheDocument());
    expect(scope.queryByText('Koffi Mensah')).not.toBeInTheDocument();
    expect(mocks.getPendingDrivers).toHaveBeenCalledTimes(1);
  });

  it('ouvre le drawer de vérification, approuve le document puis valide le chauffeur', async () => {
    const user = userEvent.setup({ delay: null, pointerEventsCheck: 0 });
    render(<AdminDriversPage />);

    const scope = within(await screen.findByRole('table'));
    const row = scope.getByText('Koffi Mensah').closest('tr') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: 'Vérifier' }));

    const drawer = await screen.findByTestId('driver-drawer');
    expect(drawer).toHaveTextContent('koffi.mensah@linkehoo.com');
    expect(await screen.findByText('Photo de profil')).toBeInTheDocument();

    // Les documents sont encore en attente : l’approbation globale est bloquée.
    const approveGlobal = within(drawer).getByRole('button', { name: 'Approuver le chauffeur' });
    expect(approveGlobal).toBeDisabled();

    // Arbitre chaque document en attente avant de pouvoir valider le compte.
    const actions = within(drawer).getByTestId('driver-doc-actions-doc-1');
    fireEvent.click(within(actions).getByRole('button', { name: 'Approuver' }));

    await waitFor(() =>
      expect(mocks.reviewDriverDocument).toHaveBeenCalledWith('d-1', 'doc-1', 'approved', undefined),
    );

    const actionsLicense = within(drawer).getByTestId('driver-doc-actions-doc-2');
    fireEvent.click(within(actionsLicense).getByRole('button', { name: 'Approuver' }));

    await waitFor(() =>
      expect(mocks.reviewDriverDocument).toHaveBeenCalledWith('d-1', 'doc-2', 'approved', undefined),
    );

    // Les deux documents étant approuvés, la décision globale s’autorise.
    const approveAfterDocs = within(drawer).getByRole('button', { name: 'Approuver le chauffeur' });
    await waitFor(() => expect(approveAfterDocs).toBeEnabled());

    fireEvent.click(approveAfterDocs);

    await waitFor(() => expect(mocks.approveDriver).toHaveBeenCalledWith('d-1'));
    await waitFor(() => expect(screen.queryByTestId('driver-drawer')).not.toBeInTheDocument());
  });

  it('exige une raison avant de rejeter le chauffeur', async () => {
    const user = userEvent.setup({ delay: null, pointerEventsCheck: 0 });
    render(<AdminDriversPage />);

    const scope = within(await screen.findByRole('table'));
    const row = scope.getByText('Koffi Mensah').closest('tr') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: 'Vérifier' }));

    const drawer = await screen.findByTestId('driver-drawer');
    const decisions = within(screen.getByTestId('driver-decision-actions'));
    fireEvent.click(decisions.getByRole('button', { name: 'Rejeter' }));

    const confirm = within(drawer).getByRole('button', { name: 'Confirmer' });
    expect(confirm).toBeDisabled();
    await user.type(within(drawer).getByPlaceholderText('Expliquez pourquoi la demande est rejetée...'), 'Documents illisibles');
    expect(confirm).toBeEnabled();

    fireEvent.click(confirm);

    await waitFor(() => expect(mocks.rejectDriver).toHaveBeenCalledWith('d-1', 'Documents illisibles'));
    await waitFor(() => expect(screen.queryByTestId('driver-drawer')).not.toBeInTheDocument());
  });
});
