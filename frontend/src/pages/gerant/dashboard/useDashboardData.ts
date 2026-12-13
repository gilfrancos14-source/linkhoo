import { useEffect, useMemo, useState } from 'react';
import type { MarketCode } from '../../../contexts/MarketContext';
import { fetchMyRooms, type Room } from '../../../data/rooms';
import { fetchCategoriesByMarket, type Category } from '../../../data/categories';
import { getReservations, type Reservation } from '../../../lib/reservations';
import { apiPayouts, type PayoutBalanceData } from '../../../lib/api';

export interface DashboardCategoryEntry {
  id: string;
  title: string;
  count: number;
  available: number;
}

export interface DashboardData {
  rooms: Room[];
  recentRooms: Room[];
  reservations: Reservation[];
  recentReservations: Reservation[];
  categories: Category[];
  categoryEntries: DashboardCategoryEntry[];
  payoutBalance: PayoutBalanceData | null;
  totalRooms: number;
  availableRooms: number;
  occupiedRooms: number;
  availableShare: number;
  occupiedShare: number;
  loading: boolean;
  balanceLoading: boolean;
  roomsError: string;
  reservationsError: string;
  balanceError: boolean;
}

/**
 * Charge et agrège les données du tableau de bord gérant.
 *
 * Chaque source garde son propre état d'échec : une réservation qui ne répond
 * pas ne doit pas empêcher l'affichage des chambres, ni bloquer la page.
 */
export function useDashboardData(market: MarketCode): DashboardData {
  const [rooms, setRooms] = useState<Room[]>([]);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [payoutBalance, setPayoutBalance] = useState<PayoutBalanceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [balanceLoading, setBalanceLoading] = useState(true);
  const [roomsError, setRoomsError] = useState('');
  const [reservationsError, setReservationsError] = useState('');
  const [balanceError, setBalanceError] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setRoomsError('');
    setReservationsError('');

    Promise.allSettled([fetchMyRooms(), getReservations()]).then(
      ([roomsResult, reservationsResult]) => {
        if (!alive) return;

        if (roomsResult.status === 'fulfilled') {
          setRooms(roomsResult.value);
        } else {
          setRoomsError('Impossible de charger vos chambres.');
        }

        if (reservationsResult.status === 'fulfilled') {
          setReservations(
            [...reservationsResult.value].sort(
              (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
            ),
          );
        } else {
          setReservationsError('Impossible de charger les demandes de réservation.');
        }

        setLoading(false);
      },
    );

    return () => {
      alive = false;
    };
  }, []);

  // Le solde est indicatif : la page Reversements reste la source pour un
  // retrait (le backend revérifie toujours le montant).
  useEffect(() => {
    let alive = true;
    apiPayouts
      .getBalance()
      .then((balance) => {
        if (!alive) return;
        setPayoutBalance(balance);
        setBalanceError(false);
      })
      .catch(() => {
        // Un solde indisponible ne doit pas casser la page, mais il ne doit
        // pas non plus afficher « 0 » : on signale l'échec.
        if (alive) setBalanceError(true);
      })
      .finally(() => {
        if (alive) setBalanceLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    fetchCategoriesByMarket(market)
      .then((items) => {
        if (alive) setCategories(items);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [market]);

  const categoryEntries = useMemo<DashboardCategoryEntry[]>(() => {
    const map = new Map<string, DashboardCategoryEntry>();
    rooms.forEach((room) => {
      const current = map.get(room.category);
      const title =
        room.categoryTitle?.trim() ||
        categories.find((category) => category.id === room.category)?.title ||
        room.category;
      map.set(room.category, {
        id: room.category,
        title,
        count: (current?.count ?? 0) + 1,
        available: (current?.available ?? 0) + (room.disponible ? 1 : 0),
      });
    });
    return [...map.values()].sort((a, b) => b.count - a.count);
  }, [rooms, categories]);

  const totalRooms = rooms.length;
  const availableRooms = rooms.filter((room) => room.disponible).length;
  const occupiedRooms = totalRooms - availableRooms;
  const availableShare = totalRooms > 0 ? Math.round((availableRooms / totalRooms) * 100) : 0;
  const occupiedShare = totalRooms > 0 ? Math.round((occupiedRooms / totalRooms) * 100) : 0;

  return {
    rooms,
    recentRooms: rooms.slice(0, 3),
    reservations,
    recentReservations: reservations.slice(0, 4),
    categories,
    categoryEntries,
    payoutBalance,
    totalRooms,
    availableRooms,
    occupiedRooms,
    availableShare,
    occupiedShare,
    loading,
    balanceLoading,
    roomsError,
    reservationsError,
    balanceError,
  };
}
