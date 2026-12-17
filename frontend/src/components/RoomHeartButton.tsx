import type { CSSProperties, MouseEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useFavorites } from '../contexts/FavoritesContext';
import { marketSlugFromPath } from '../contexts/MarketContext';
import HeartIcon from './landing/HeartIcon';
import './RoomHeartButton.css';

interface RoomHeartButtonProps {
  roomId: string | null | undefined;
  title?: string | null;
  /** Classe de positionnement fournie par la page qui héberge le bouton. */
  className?: string;
  /** Variante « material » : icône Material Symbols au lieu du SVG. */
  variant?: 'svg' | 'material';
}

/**
 * Cœur « ajouter/retirer des favoris » partagé par toutes les pages qui
 * affichent une chambre : recherche, accueil, fiches, catalogue, tableau de
 * bord client, séjours et favoris. Une seule source de vérité (FavoritesContext)
 * garantit qu'un favori ajouté sur une page apparaît immédiatement sur toutes
 * les autres, quelle que soit la page courante.
 */
export default function RoomHeartButton({
  roomId,
  title,
  className = '',
  variant = 'svg',
}: RoomHeartButtonProps) {
  const { isFavorite, toggle, signedIn } = useFavorites();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const saved = Boolean(roomId && isFavorite(roomId));
  const name = title || 'cette chambre';

  const onClick = (event: MouseEvent<HTMLButtonElement>) => {
    // Certains cœurs sont à l'intérieur d'un <Link> : sans ces deux appels,
    // cliquer sur le cœur ouvrirait aussi la fiche chambre.
    event.preventDefault();
    event.stopPropagation();
    if (!roomId) return;
    if (!signedIn) {
      navigate(`/${marketSlugFromPath(pathname) ?? 'ci'}/login`);
      return;
    }
    void toggle(roomId).catch(() => {
      // L'état optimiste est restauré par le contexte en cas d'échec réseau.
    });
  };

  return (
    <button
      type="button"
      className={`room-heart${saved ? ' room-heart--saved' : ''}${className ? ` ${className}` : ''}`}
      aria-label={saved ? `Retirer ${name} des favoris` : `Ajouter ${name} aux favoris`}
      aria-pressed={saved}
      onClick={onClick}
    >
      {variant === 'svg' ? (
        <HeartIcon width={18} height={18} filled={saved} />
      ) : (
        <span
          className="material-symbols-outlined text-title-md"
          style={{ fontVariationSettings: saved ? "'FILL' 1" : "'FILL' 0" } as CSSProperties}
          aria-hidden="true"
        >
          favorite
        </span>
      )}
    </button>
  );
}
