import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { fetchMyRooms, updateRoom, type Room } from '../../data/rooms';
import { emptyForm, type PreviewSnapshot } from './ajouter-chambre/form';
import ChambreFormPage from './ChambreFormPage';
import ChambreFormMaq3 from './ChambreFormMaq3';
import { useHomePath } from '../../hooks/useHomePath';

const ROOM_NOT_FOUND_MESSAGE = 'Chambre introuvable ou ne vous appartient pas.';

export default function ModifierChambreMaq3() {
  const { id } = useParams<{ id: string }>();
  const homePath = useHomePath();
  const chambresPath = `${homePath}/gerant/chambres`;

  const [room, setRoom] = useState<Room | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewSnapshot>({
    form: { ...emptyForm },
    photos: [],
    mainPhotoIndex: 0,
    categoryTitle: '',
  });

  const handlePreviewChange = useCallback(
    (snapshot: PreviewSnapshot) => setPreview(snapshot),
    [],
  );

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
      setError('ID de la chambre manquant dans l\'URL');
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
          setError('Une erreur est survenue lors de la récupération des données de la chambre. Veuillez réessayer.');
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

  if (loading) {
    return (
      <div className="card p-8 text-center">
        <p className="text-sm text-slate-500">Chargement...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="card p-8 text-center">
        <p className="text-sm text-slate-600" role="alert">
          {error}
        </p>
        <Link
          to={chambresPath}
          className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-blue-700 hover:text-blue-800"
        >
          Retour à mes chambres
        </Link>
      </div>
    );
  }

  return (
    <ChambreFormPage
      heading="Modifier la chambre"
      intro="Mettez à jour les informations de votre annonce."
      backPath={chambresPath}
      preview={preview}
    >
      <ChambreFormMaq3
        onPreviewChange={handlePreviewChange}
        room={room || undefined}
        saveRoom={handleSaveRoom}
      />
    </ChambreFormPage>
  );
}
