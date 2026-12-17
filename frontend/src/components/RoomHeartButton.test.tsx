import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import RoomHeartButton from './RoomHeartButton';

const mocks = vi.hoisted(() => ({
  favorites: {
    isFavorite: vi.fn<() => boolean>(),
    toggle: vi.fn<() => Promise<boolean>>(),
    signedIn: true,
  },
}));

vi.mock('../contexts/FavoritesContext', () => ({
  useFavorites: () => mocks.favorites,
}));

function renderHeart(entry = '/bj/appartements') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/bj/appartements" element={<RoomHeartButton roomId="room1" title="Suite vue mer" />} />
        <Route path="/bj/chambre/room1" element={<div data-testid="room-page" />} />
        <Route path="/bj/login" element={<div data-testid="login-page" />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  mocks.favorites.signedIn = true;
  mocks.favorites.isFavorite.mockReturnValue(false);
  mocks.favorites.toggle.mockResolvedValue(true);
});

describe('RoomHeartButton — identique sur toutes les pages', () => {
  it('ajoute la chambre aux favoris et annonce son état', () => {
    renderHeart();

    const heart = screen.getByRole('button', { name: 'Ajouter Suite vue mer aux favoris' });
    expect(heart).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(heart);

    expect(mocks.favorites.toggle).toHaveBeenCalledWith('room1');
  });

  it('affiche « Retirer » et aria-pressed=true pour une chambre déjà favorite', () => {
    mocks.favorites.isFavorite.mockReturnValue(true);
    renderHeart();

    expect(
      screen.getByRole('button', { name: 'Retirer Suite vue mer des favoris' }),
    ).toHaveAttribute('aria-pressed', 'true');
  });

  it('renvoie vers la connexion du marché courant sans session', () => {
    mocks.favorites.signedIn = false;
    renderHeart();

    fireEvent.click(screen.getByRole('button', { name: /aux favoris/ }));

    expect(mocks.favorites.toggle).not.toHaveBeenCalled();
    expect(screen.getByTestId('login-page')).toBeInTheDocument();
  });

  it('n’ouvre pas la fiche chambre quand le cœur est dans un lien', () => {
    render(
      <MemoryRouter initialEntries={['/bj/appartements']}>
        <Routes>
          <Route
            path="/bj/appartements"
            element={
              <Link to="/bj/chambre/room1">
                <img src="/room.jpg" alt="Suite vue mer" />
                <RoomHeartButton roomId="room1" title="Suite vue mer" />
              </Link>
            }
          />
          <Route path="/bj/chambre/room1" element={<div data-testid="room-page" />} />
          <Route path="/bj/login" element={<div data-testid="login-page" />} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: /aux favoris/ }));

    expect(screen.queryByTestId('room-page')).not.toBeInTheDocument();
    expect(mocks.favorites.toggle).toHaveBeenCalledWith('room1');
  });
});
