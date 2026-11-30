import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { MarketProvider } from '../contexts/MarketContext';
import { fetchRoomById } from '../data/rooms';
import RoomGalleryPage from './RoomGalleryPage';

vi.mock('../data/rooms', () => ({
  fetchRoomById: vi.fn(),
}));

const room = {
  title: 'Suite vue mer',
  img: '/photos/1.jpg',
  images: ['/photos/2.jpg', '/photos/3.jpg', '/photos/4.jpg'],
  imageLabels: {
    '/photos/1.jpg': 'chambre',
    '/photos/2.jpg': 'chambre',
    '/photos/3.jpg': 'cuisine',
  },
};

function renderGallery() {
  return render(
    <MemoryRouter initialEntries={['/ci/chambre/r1/photos']}>
      <MarketProvider>
        <Routes>
          <Route path="/:market/chambre/:id/photos" element={<RoomGalleryPage />} />
        </Routes>
      </MarketProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.mocked(fetchRoomById).mockResolvedValue(room as never);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('RoomGalleryPage', () => {
  it('affiche la navigation, le pied de page et le titre galerie', () => {
    renderGallery();

    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(screen.getByRole('contentinfo')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Galerie Photo' })).toBeInTheDocument();
  });

  it('affiche une vignette par type et les sections correspondantes', async () => {
    renderGallery();

    expect(await screen.findByRole('heading', { level: 2, name: 'Chambre' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Cuisine' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Autres photos' })).toBeInTheDocument();
    expect(document.querySelectorAll('.rg-type')).toHaveLength(3);
    expect(document.querySelectorAll('.rg-tile img')).toHaveLength(4);
  });

  it('ouvre la visionneuse au clic sur une photo', async () => {
    renderGallery();

    fireEvent.click(await screen.findByRole('button', { name: 'Ouvrir la photo 1' }));

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
  });

  it('affiche un état vide sans photo', async () => {
    vi.mocked(fetchRoomById).mockResolvedValue({ ...room, img: '', images: [] } as never);
    renderGallery();

    expect(await screen.findByText('Aucune photo disponible pour cette chambre.')).toBeInTheDocument();
  });
});
