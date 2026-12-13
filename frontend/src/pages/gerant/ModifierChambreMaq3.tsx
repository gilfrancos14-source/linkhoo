import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertCircle, Loader2 } from 'lucide-react';
import { fetchMyRooms, updateRoom, type Room } from '../../data/rooms';
import { useHomePath } from '../../hooks/useHomePath';
import { useGerantChrome } from '../../hooks/useGerantChrome';
import GerantPageFrame from '../../components/gerant/chrome/GerantPageFrame';
import ChambreFormMaq3 from './ChambreFormMaq3';

const ROOM_NOT_FOUND_MESSAGE = 'Chambre introuvable ou ne vous appartient pas.';

export default function ModifierChambreMaq3() {
  const { id } = useParams<{ id: string }>();
  const homePath = useHomePath();
  const gerantPath = `${homePath}/gerant`;
  const chambresPath = `${gerantPath}/chambres`;
  const chrome = useGerantChrome();

  const [room, setRoom] = useState<Room | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const handleSaveRoom = async (payload: Omit<Room, 'id'>) => {
    if (!room || !room.id) {
      return;
    }
    // `disponible` est piloté par la bascule de la liste : une modification
    // d'annonce ne doit pas remettre la chambre en ligne.
    const { disponible: _ignoredDisponible, ...updates } = payload;
    await updateRoom(room.id, updates);
  };

  useEffect(() => {
    let alive = true;
    if (!id) {
      setError("ID de la chambre manquant dans l'URL");
      setLoading(false);
      return;
    }

    setLoading(true);
    fetchMyRooms()
      .then((rooms) => {
        const foundRoom = rooms.find((candidate) => candidate.id === id);
        if (!foundRoom) {
          setError(ROOM_NOT_FOUND_MESSAGE);
          return;
        }
        if (alive) {
          setRoom(foundRoom);
        }
      })
      .catch(() => {
        if (alive) {
          setError(
            'Une erreur est survenue lors de la récupération des données de la chambre. Veuillez réessayer.',
          );
        }
      })
      .finally(() => {
        if (alive) {
          setLoading(false);
        }
      });

    return () => {
      alive = false;
    };
  }, [id]);

  if (loading || error || !room) {
    return (
      <GerantPageFrame
        gerantPath={gerantPath}
        displayName={chrome.displayName}
        initials={chrome.initials}
        isVerified={chrome.gerant?.is_verified}
      >
        <section className="mx-auto w-full max-w-2xl rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-8 text-center shadow-sm dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          {loading ? (
            <p className="inline-flex items-center gap-2 text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              <Loader2 size={18} className="animate-spin" aria-hidden="true" />
              Chargement…
            </p>
          ) : (
            <>
              <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container">
                <AlertCircle size={24} aria-hidden="true" />
              </span>
              <p
                className="mt-3 text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
                role="alert"
              >
                {error ?? ROOM_NOT_FOUND_MESSAGE}
              </p>
              <Link
                to={chambresPath}
                className="mt-4 inline-flex items-center gap-2 font-label text-label-md text-light-on-secondary-container hover:underline dark:text-accent-orange"
              >
                Retour à mes chambres
              </Link>
            </>
          )}
        </section>
      </GerantPageFrame>
    );
  }

  return <ChambreFormMaq3 room={room} saveRoom={handleSaveRoom} />;
}
