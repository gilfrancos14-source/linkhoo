import { useCallback, useEffect, useMemo, useState } from 'react';
import type { MarketCode } from '../../../contexts/MarketContext';
import { fetchMyRooms, toggleRoom, updateRoom, type Room } from '../../../data/rooms';
import { fetchCategoriesByMarket, type Category } from '../../../data/categories';

export type RoomStatusFilter = 'all' | 'available' | 'occupied';
export type RoomSortKey = 'recent' | 'price-asc' | 'price-desc';

export interface ChambresFilters {
  search: string;
  category: string;
  status: RoomStatusFilter;
  sort: RoomSortKey;
  popularOnly: boolean;
}

export interface ChambreCategoryEntry {
  id: string;
  title: string;
  count: number;
}

export interface ChambresData {
  rooms: Room[];
  loading: boolean;
  error: string;
  actionError: string;
  busyId: string;
  filtered: Room[];
  counts: { total: number; available: number; occupied: number; popular: number };
  categoryOptions: Array<{ id: string; title: string }>;
  categoryEntries: ChambreCategoryEntry[];
  categoryTitle: (id: string) => string;
  toggleAvailability: (room: Room) => Promise<void>;
  togglePopular: (room: Room) => Promise<void>;
  reload: () => void;
}

/**
 * Données et actions de la page « Mes chambres ».
 *
 * Les appels restent ceux du reste de l'espace gérant (`fetchMyRooms`,
 * `toggleRoom`, `updateRoom`), afin qu'aucune règle métier ne soit dupliquée
 * côté page. Le hook ne s'occupe que du chargement, du filtrage et des
 * mutations optimistes.
 */
export function useChambresData(
  market: MarketCode | null | undefined,
  filters: ChambresFilters,
): ChambresData {
  const [rooms, setRooms] = useState<Room[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');

    fetchMyRooms()
      .then((items) => {
        if (alive) setRooms(items);
      })
      .catch(() => {
        if (alive) setError('Impossible de charger vos chambres.');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [reloadToken]);

  useEffect(() => {
    if (!market) return;
    let alive = true;

    fetchCategoriesByMarket(market)
      .then((items) => {
        if (alive) setCategories(items);
      })
      // Les catégories ne sont qu'un libellé de repli : l'identifiant brut
      // reste affichable, une panne ici ne doit pas masquer les chambres.
      .catch(() => {});

    return () => {
      alive = false;
    };
  }, [market]);

  const categoryTitle = useCallback(
    (id: string): string => categories.find((category) => category.id === id)?.title ?? id,
    [categories],
  );

  const searchQuery = filters.search.trim().toLowerCase();

  const filtered = useMemo(() => {
    const items = rooms.filter((room) => {
      if (filters.category !== 'all' && room.category !== filters.category) return false;
      if (filters.status === 'available' && !room.disponible) return false;
      if (filters.status === 'occupied' && room.disponible) return false;
      if (filters.popularOnly && !room.isPopular) return false;
      if (!searchQuery) return true;

      return [room.title, room.quartier, room.ville, categoryTitle(room.category)]
        .join(' ')
        .toLowerCase()
        .includes(searchQuery);
    });

    if (filters.sort === 'price-asc') return [...items].sort((a, b) => a.priceNum - b.priceNum);
    if (filters.sort === 'price-desc') return [...items].sort((a, b) => b.priceNum - a.priceNum);
    return items;
  }, [
    rooms,
    filters.category,
    filters.status,
    filters.popularOnly,
    filters.sort,
    searchQuery,
    categoryTitle,
  ]);

  const counts = useMemo(() => {
    const available = rooms.filter((room) => room.disponible).length;
    return {
      total: rooms.length,
      available,
      occupied: rooms.length - available,
      popular: rooms.filter((room) => room.isPopular).length,
    };
  }, [rooms]);

  const categoryOptions = useMemo(() => {
    const map = new Map<string, string>();
    rooms.forEach((room) => {
      if (!map.has(room.category)) map.set(room.category, categoryTitle(room.category));
    });
    return [...map.entries()].map(([id, title]) => ({ id, title }));
  }, [rooms, categoryTitle]);

  const categoryEntries = useMemo(() => {
    const map = new Map<string, ChambreCategoryEntry>();
    rooms.forEach((room) => {
      const current = map.get(room.category);
      map.set(room.category, {
        id: room.category,
        title: categoryTitle(room.category),
        count: (current?.count ?? 0) + 1,
      });
    });
    return [...map.values()].sort((a, b) => a.title.localeCompare(b.title));
  }, [rooms, categoryTitle]);

  async function toggleAvailability(room: Room) {
    if (busyId) return;
    setBusyId(room.id);
    setActionError('');
    try {
      const updated = await toggleRoom(room.id);
      setRooms((current) => current.map((item) => (item.id === room.id ? updated : item)));
    } catch {
      setActionError('Impossible de modifier la disponibilité de cette chambre.');
    } finally {
      setBusyId('');
    }
  }

  async function togglePopular(room: Room) {
    if (busyId) return;
    setBusyId(room.id);
    setActionError('');
    try {
      await updateRoom(room.id, { isPopular: !room.isPopular });
      setRooms((current) =>
        current.map((item) =>
          item.id === room.id ? { ...item, isPopular: !item.isPopular } : item,
        ),
      );
    } catch {
      setActionError('Impossible de modifier le statut populaire de cette chambre.');
    } finally {
      setBusyId('');
    }
  }

  return {
    rooms,
    loading,
    error,
    actionError,
    busyId,
    filtered,
    counts,
    categoryOptions,
    categoryEntries,
    categoryTitle,
    toggleAvailability,
    togglePopular,
    reload: () => setReloadToken((value) => value + 1),
  };
}
