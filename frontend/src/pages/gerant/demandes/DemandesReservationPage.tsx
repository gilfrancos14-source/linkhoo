import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  BedDouble,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Mail,
  MapPin,
  ShowerHead,
  X,
} from 'lucide-react';
import { useHomePath } from '../../../hooks/useHomePath';
import { useGerantChrome } from '../../../hooks/useGerantChrome';
import GerantPageFrame from '../../../components/gerant/chrome/GerantPageFrame';
import { fetchMyRooms, type Room } from '../../../data/rooms';
import {
  getReservations,
  statutLabels,
  updateReservationStatut,
  type Reservation,
} from '../../../lib/reservations';
import { formatPrice } from '../../../lib/roomDisplay';

type TabKey = 'toutes' | 'en_attente' | 'confirmee' | 'annulee';

const PAGE_SIZE = 8;

const TABS: Array<{ key: TabKey; label: string; dot?: string; active: string; idle: string }> = [
  {
    key: 'toutes',
    label: 'Toutes',
    active: 'bg-light-primary text-light-on-primary dark:bg-accent-orange dark:text-light-primary',
    idle:
      'border border-light-outline-variant bg-light-surface-container-low text-light-on-surface-variant hover:border-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant',
  },
  {
    key: 'en_attente',
    label: 'En attente',
    dot: 'bg-accent-orange',
    active: 'bg-accent-orange text-light-primary',
    idle:
      'border border-light-outline-variant bg-light-surface-container-low text-light-on-surface-variant hover:border-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant',
  },
  {
    key: 'confirmee',
    label: 'Confirmées',
    dot: 'bg-success',
    active: 'bg-success text-white',
    idle:
      'border border-light-outline-variant bg-light-surface-container-low text-light-on-surface-variant hover:border-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant',
  },
  {
    key: 'annulee',
    label: 'Refusées',
    dot: 'bg-light-error dark:bg-dark-error',
    active: 'bg-light-error text-white dark:bg-dark-error',
    idle:
      'border border-light-outline-variant bg-light-surface-container-low text-light-on-surface-variant hover:border-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant',
  },
];


function statusBadgeClass(statut: Reservation['statut']): string {
  if (statut === 'confirmee') {
    return 'bg-success-container text-on-success-container';
  }
  if (statut === 'annulee') {
    return 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container';
  }
  return 'bg-accent-orange-soft text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container';
}

function initialsOf(name: string): string {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part.charAt(0))
      .join('')
      .toUpperCase() || 'CL'
  );
}

function isoToDate(iso: string): Date | null {
  if (!iso) return null;
  const [year, month, day] = iso.split('-').map(Number);
  if (!year || !month || !day) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatShort(iso: string): string {
  const date = isoToDate(iso);
  if (!date) return '—';
  return date.toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function formatDateTime(iso: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return (
    date.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }) +
    ` à ${date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`
  );
}

function nightsOf(reservation: Reservation): number {
  const start = isoToDate(reservation.dateDebut)?.getTime();
  const end = isoToDate(reservation.dateFin)?.getTime();
  if (start === undefined || end === undefined) return reservation.dureeNombre;
  const nights = Math.round((end - start) / 86_400_000);
  return Number.isFinite(nights) && nights > 0 ? nights : 1;
}

function nightsLabel(count: number): string {
  return `${count} nuit${count > 1 ? 's' : ''}`;
}

function roomsLabel(count: number): string {
  return `${count} chambre${count > 1 ? 's' : ''}`;
}

function bathsLabel(count: number): string {
  return `${count} salle${count > 1 ? 's' : ''} d'eau`;
}

export default function DemandesReservationPage() {
  const homePath = useHomePath();
  const chrome = useGerantChrome();
  const gerantPath = `${homePath}/gerant`;
  const reservationsPath = `${gerantPath}/reservations`;

  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [tab, setTab] = useState<TabKey>('toutes');
  const [roomFilter, setRoomFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [actionMessage, setActionMessage] = useState('');
  const [updating, setUpdating] = useState(false);

  useEffect(() => {
    let alive = true;
    Promise.allSettled([getReservations(), fetchMyRooms()])
      .then(([reservationsResult, roomsResult]) => {
        if (!alive) return;

        if (roomsResult.status === 'fulfilled') {
          setRooms(roomsResult.value);
        }

        if (reservationsResult.status === 'fulfilled') {
          const sorted = [...reservationsResult.value].sort(
            (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
          );
          setReservations(sorted);
          setSelectedId((current) =>
            current && sorted.some((item) => item.id === current) ? current : sorted[0]?.id ?? '',
          );
        } else {
          setError('Impossible de charger les demandes de réservation.');
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const roomsById = useMemo(() => new Map(rooms.map((room) => [room.id, room])), [rooms]);
  const roomOptions = useMemo(() => {
    const seen = new Map<string, string>();
    reservations.forEach((reservation) => {
      if (!seen.has(reservation.roomId)) {
        seen.set(
          reservation.roomId,
          roomsById.get(reservation.roomId)?.title ?? reservation.roomTitle,
        );
      }
    });
    return [...seen.entries()];
  }, [reservations, roomsById]);

  const counts = {
    toutes: reservations.length,
    en_attente: reservations.filter((item) => item.statut === 'en_attente').length,
    confirmee: reservations.filter((item) => item.statut === 'confirmee').length,
    annulee: reservations.filter((item) => item.statut === 'annulee').length,
  };

  const filtered = reservations.filter((reservation) => {
    if (tab !== 'toutes' && reservation.statut !== tab) return false;
    if (roomFilter !== 'all' && reservation.roomId !== roomFilter) return false;
    return true;
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const paged = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const selected = reservations.find((reservation) => reservation.id === selectedId) ?? null;
  const selectedRoom = selected ? roomsById.get(selected.roomId) ?? null : null;

  function changeTab(next: TabKey) {
    setTab(next);
    setPage(1);
  }

  function changeRoom(next: string) {
    setRoomFilter(next);
    setPage(1);
  }

  async function changeStatut(statut: 'confirmee' | 'annulee') {
    if (!selected || updating) return;
    setUpdating(true);
    setActionError('');
    setActionMessage('');
    try {
      await updateReservationStatut(selected.id, statut);
      setReservations((current) =>
        current.map((item) => (item.id === selected.id ? { ...item, statut } : item)),
      );
      setActionMessage(statut === 'confirmee' ? 'Réservation confirmée.' : 'Demande refusée.');
    } catch {
      setActionError(
        statut === 'confirmee'
          ? 'Impossible de confirmer cette réservation.'
          : 'Impossible de refuser cette demande.',
      );
    } finally {
      setUpdating(false);
    }
  }

  const pageNumbers = Array.from({ length: totalPages }, (_, index) => index + 1).slice(0, 5);

  return (
    <GerantPageFrame
      gerantPath={gerantPath}
      displayName={chrome.displayName}
      initials={chrome.initials}
      isVerified={chrome.gerant?.is_verified}
    >
      <div className="flex flex-col gap-gutter-sm">
        <nav
          aria-label="Fil d'Ariane"
          className="flex items-center gap-1.5 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
        >
          <Link
            to={gerantPath}
            className="transition-colors hover:text-light-primary dark:hover:text-dark-on-surface"
          >
            Accueil
          </Link>
          <ChevronRight size={15} aria-hidden="true" />
          <Link
            to={reservationsPath}
            className="transition-colors hover:text-light-primary dark:hover:text-dark-on-surface"
          >
            Réservations
          </Link>
          <ChevronRight size={15} aria-hidden="true" />
          <span className="font-label text-label-md text-light-primary dark:text-dark-on-surface">
            Demandes
          </span>
        </nav>

        <div className="flex flex-col justify-between gap-gutter-md sm:flex-row sm:items-center">
          <div className="flex flex-col gap-1">
            <h1 className="text-balance font-headline text-display-lg-mobile text-light-primary dark:text-dark-on-surface sm:text-headline-lg">
              Demandes de réservation
            </h1>
            <p className="text-pretty text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Gérez les demandes de réservation et confirmez ou refusez selon la disponibilité de
              vos chambres.
            </p>
          </div>
          <Link
            to={`${reservationsPath}/calendrier`}
            className="inline-flex w-fit shrink-0 items-center justify-center gap-gutter-xs rounded-lg border border-light-outline-variant bg-light-surface-container-lowest px-4 py-2.5 font-label text-label-md text-light-primary transition-colors hover:border-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface"
          >
            <CalendarDays size={18} aria-hidden="true" />
            Voir le calendrier
          </Link>
        </div>
      </div>

      {error && (
        <p
          role="alert"
          className="rounded-xl border border-light-error-container bg-light-error-container px-4 py-3 text-body-sm text-light-on-error-container dark:border-dark-error-container dark:bg-dark-error-container dark:text-dark-on-error-container"
        >
          {error}
        </p>
      )}
      {loading && !error && (
        <p className="text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Chargement de vos demandes...
        </p>
      )}

      <section
        aria-label="Filtres des demandes"
        className="flex flex-col justify-between gap-gutter-md rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md shadow-xs dark:border-dark-outline-variant dark:bg-dark-surface-container-low lg:flex-row lg:items-center"
      >
        <div className="flex flex-wrap items-center gap-gutter-xs" aria-label="Filtrer par statut">
          {TABS.map((item) => {
            const active = tab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                aria-pressed={active}
                onClick={() => changeTab(item.key)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 font-label text-label-md transition-colors duration-state-change ${active ? item.active : item.idle}`}
              >
                {item.dot && !active && <span className={`h-2 w-2 rounded-full ${item.dot}`} aria-hidden="true" />}
                <span>{item.label}</span>
                <span className={`font-mono text-label-sm tabular-nums ${active ? 'opacity-90' : 'opacity-80'}`}>
                  ({counts[item.key]})
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-col items-stretch gap-gutter-sm sm:flex-row sm:items-center">
          <div className="relative flex items-center">
            <BedDouble
              size={18}
              className="pointer-events-none absolute left-3 text-light-on-surface-variant dark:text-dark-on-surface-variant"
              aria-hidden="true"
            />
            <select
              aria-label="Filtrer par chambre"
              value={roomFilter}
              onChange={(event) => changeRoom(event.target.value)}
              className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container-low py-2 pl-9 pr-8 text-body-sm text-light-on-surface focus:border-accent-orange focus:outline-none focus:ring-2 focus:ring-accent-orange-soft dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:focus:ring-dark-secondary-container sm:w-56"
            >
              <option value="all">Toutes les chambres</option>
              {roomOptions.map(([id, title]) => (
                <option key={id} value={id}>
                  {title}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 items-start gap-gutter-lg xl:grid-cols-12">
        <section
          aria-label="Liste des demandes de réservation"
          className="flex flex-col overflow-hidden rounded-xl border border-light-outline-variant bg-light-surface-container-lowest shadow-xs dark:border-dark-outline-variant dark:bg-dark-surface-container-low xl:col-span-8"
        >
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[760px] border-collapse text-left">
              <thead>
                <tr className="border-b border-light-outline-variant bg-light-surface-container-low dark:border-dark-outline-variant dark:bg-dark-surface-container">
                  <th scope="col" className="px-4 py-3 font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">Demandeur</th>
                  <th scope="col" className="px-4 py-3 font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">Chambre</th>
                  <th scope="col" className="px-4 py-3 font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">Dates</th>
                  <th scope="col" className="px-4 py-3 font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">Montant</th>
                  <th scope="col" className="px-4 py-3 text-right font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">Statut</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {!loading && !error && paged.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {reservations.length === 0
                        ? 'Aucune demande de réservation pour le moment.'
                        : 'Aucune demande ne correspond à vos filtres.'}
                    </td>
                  </tr>
                )}
                {paged.map((reservation) => {
                  const room = roomsById.get(reservation.roomId) ?? null;
                  const selectedRow = reservation.id === selectedId;
                  return (
                    <tr
                      key={reservation.id}
                      onClick={() => setSelectedId(reservation.id)}
                      className={`cursor-pointer transition-colors hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container ${selectedRow ? 'bg-accent-orange-soft/40 dark:bg-dark-secondary-container/30' : ''}`}
                    >
                      <td className="px-4 py-4">
                        <div className="flex items-center gap-3">
                          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-light-primary font-label text-label-md text-light-on-primary dark:bg-accent-orange dark:text-light-primary">
                            {initialsOf(reservation.clientName)}
                          </span>
                          <div className="min-w-0">
                            <p className="truncate font-label text-label-md text-light-primary dark:text-dark-on-surface">{reservation.clientName}</p>
                            <p className="truncate text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{reservation.clientEmail}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-4">
                        <p className="font-label text-label-md text-light-primary dark:text-dark-on-surface">{room?.title ?? reservation.roomTitle}</p>
                        <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{[room?.quartier, room?.ville].filter(Boolean).join(', ') || '—'}</p>
                      </td>
                      <td className="px-4 py-4 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        <p>Du {formatShort(reservation.dateDebut)} au {formatShort(reservation.dateFin)}</p>
                        <p>{nightsLabel(nightsOf(reservation))}</p>
                      </td>
                      <td className="px-4 py-4 font-label text-label-md tabular-nums text-light-primary dark:text-dark-on-surface">
                        {formatPrice(reservation.montant)} FCFA
                      </td>
                      <td className="px-4 py-4 text-right">
                        <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 font-label text-label-sm ${statusBadgeClass(reservation.statut)}`}>
                          {statutLabels[reservation.statut]}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant md:hidden">
            {!loading && !error && paged.length === 0 && (
              <p className="px-4 py-10 text-center text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {reservations.length === 0 ? 'Aucune demande de réservation pour le moment.' : 'Aucune demande ne correspond à vos filtres.'}
              </p>
            )}
            {paged.map((reservation) => {
              const room = roomsById.get(reservation.roomId) ?? null;
              const selectedRow = reservation.id === selectedId;
              return (
                <button
                  key={reservation.id}
                  type="button"
                  onClick={() => setSelectedId(reservation.id)}
                  className={`flex w-full flex-col gap-2 p-4 text-left ${selectedRow ? 'bg-accent-orange-soft/40 dark:bg-dark-secondary-container/30' : ''}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-label text-label-md text-light-primary dark:text-dark-on-surface">{reservation.clientName}</p>
                      <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{room?.title ?? reservation.roomTitle}</p>
                    </div>
                    <span className={`inline-flex items-center rounded-full px-2.5 py-1 font-label text-label-sm ${statusBadgeClass(reservation.statut)}`}>
                      {statutLabels[reservation.statut]}
                    </span>
                  </div>
                  <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Du {formatShort(reservation.dateDebut)} au {formatShort(reservation.dateFin)} · {formatPrice(reservation.montant)} FCFA
                  </p>
                </button>
              );
            })}
          </div>

          <footer className="flex items-center justify-between gap-gutter-sm border-t border-light-outline-variant bg-light-surface-container-low px-4 py-3 dark:border-dark-outline-variant dark:bg-dark-surface-container">
            <span className="text-body-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {filtered.length} demande{filtered.length > 1 ? 's' : ''} au total
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label="Page précédente"
                onClick={() => setPage(Math.max(1, currentPage - 1))}
                disabled={currentPage <= 1}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface-variant transition-colors disabled:cursor-not-allowed disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant"
              >
                <ChevronLeft size={18} aria-hidden="true" />
              </button>
              {pageNumbers.map((number) => (
                <button
                  key={number}
                  type="button"
                  onClick={() => setPage(number)}
                  aria-current={number === currentPage ? 'page' : undefined}
                  className={`inline-flex h-8 w-8 items-center justify-center rounded-lg font-label text-label-sm tabular-nums ${number === currentPage ? 'bg-light-primary text-light-on-primary dark:bg-accent-orange dark:text-light-primary' : 'border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant'}`}
                >
                  {number}
                </button>
              ))}
              <button
                type="button"
                aria-label="Page suivante"
                onClick={() => setPage(Math.min(totalPages, currentPage + 1))}
                disabled={currentPage >= totalPages}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface-variant transition-colors disabled:cursor-not-allowed disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant"
              >
                <ChevronRight size={18} aria-hidden="true" />
              </button>
            </div>
          </footer>
        </section>

        <aside
          aria-label="Détails de la demande sélectionnée"
          className="flex flex-col overflow-hidden rounded-xl border border-light-outline-variant bg-light-surface-container-lowest shadow-xs dark:border-dark-outline-variant dark:bg-dark-surface-container-low xl:sticky xl:top-24 xl:col-span-4"
        >
          <div className="flex items-center justify-between gap-gutter-sm border-b border-light-outline-variant px-gutter-md py-3.5 dark:border-dark-outline-variant">
            <Link
              to={reservationsPath}
              className="inline-flex items-center gap-1 font-label text-label-md text-light-on-surface-variant transition-colors hover:text-light-primary dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface"
            >
              <ArrowLeft size={18} aria-hidden="true" />
              <span>Retour à la liste</span>
            </Link>
            <span className="font-mono text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {selected ? `#${selected.id.slice(0, 8).toUpperCase()}` : '—'}
            </span>
          </div>

          {selected ? (
            <div className="flex flex-col gap-gutter-md p-gutter-md sm:p-gutter-lg">
              <div className="flex items-start justify-between gap-gutter-sm">
                <div className="flex min-w-0 items-center gap-gutter-sm">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-light-primary font-headline text-title-md text-light-on-primary dark:bg-accent-orange dark:text-light-primary">
                    {initialsOf(selected.clientName)}
                  </div>
                  <div className="min-w-0">
                    <h2 className="truncate font-headline text-title-lg text-light-primary dark:text-dark-on-surface">
                      {selected.clientName}
                    </h2>
                    <p className="truncate text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {selected.clientEmail}
                    </p>
                  </div>
                </div>
                <span className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 font-label text-label-sm ${statusBadgeClass(selected.statut)}`}>
                  {statutLabels[selected.statut]}
                </span>
              </div>

              <div className="flex flex-col gap-gutter-sm rounded-xl border border-light-outline-variant bg-light-surface-container-low p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container">
                <div className="flex items-center justify-between gap-gutter-sm">
                  <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Chambre</span>
                  <span className="text-right font-label text-label-md text-light-primary dark:text-dark-on-surface">{selectedRoom?.title ?? selected.roomTitle}</span>
                </div>
                <div className="flex items-center justify-between gap-gutter-sm">
                  <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Période</span>
                  <span className="text-right font-label text-label-md text-light-primary dark:text-dark-on-surface">Du {formatShort(selected.dateDebut)} au {formatShort(selected.dateFin)}</span>
                </div>
                <div className="flex items-center justify-between gap-gutter-sm">
                  <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Durée</span>
                  <span className="text-right font-label text-label-md text-light-primary dark:text-dark-on-surface">{nightsLabel(nightsOf(selected))}</span>
                </div>
                <div className="mt-1 flex items-center justify-between gap-gutter-sm border-t border-light-outline-variant pt-2 dark:border-dark-outline-variant">
                  <span className="font-label text-label-md text-light-primary dark:text-dark-on-surface">Montant estimé</span>
                  <span className="font-mono text-title-md tabular-nums text-light-primary dark:text-accent-orange">{formatPrice(selected.montant)} FCFA</span>
                </div>
              </div>

              <div className="flex flex-wrap gap-x-gutter-md gap-y-1 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                <span className="inline-flex items-center gap-1"><MapPin size={15} aria-hidden="true" />{[selectedRoom?.quartier, selectedRoom?.ville].filter(Boolean).join(', ') || '—'}</span>
                <span className="inline-flex items-center gap-1"><BedDouble size={15} aria-hidden="true" />{selectedRoom ? roomsLabel(selectedRoom.chambres) : '—'}</span>
                <span className="inline-flex items-center gap-1"><ShowerHead size={15} aria-hidden="true" />{selectedRoom ? bathsLabel(selectedRoom.douches) : '—'}</span>
              </div>

              <div className="flex flex-col gap-1.5">
                <span className="font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Message du voyageur
                </span>
                <p className="text-pretty rounded-xl border border-light-outline-variant bg-light-surface-container-low p-3.5 text-body-sm text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface">
                  Aucun message joint à cette demande.
                </p>
              </div>

              <p className="inline-flex items-center gap-1 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                <Clock3 size={15} aria-hidden="true" />Demande le {formatDateTime(selected.createdAt)}
              </p>

              {actionError && <p role="alert" className="text-body-sm font-medium text-light-error dark:text-dark-error">{actionError}</p>}
              {actionMessage && <p className="text-body-sm font-medium text-success">{actionMessage}</p>}

              {selected.statut === 'en_attente' && (
                <div className="flex flex-col gap-gutter-xs pt-1">
                  <div className="grid grid-cols-2 gap-gutter-sm">
                    <button
                      type="button"
                      onClick={() => void changeStatut('confirmee')}
                      disabled={updating}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-accent-orange px-4 py-2.5 font-label text-label-md text-light-primary shadow-xs transition-colors hover:bg-light-secondary hover:text-light-on-primary disabled:opacity-60"
                    >
                      <Check size={18} aria-hidden="true" />
                      <span>{updating ? 'Mise à jour...' : 'Confirmer'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void changeStatut('annulee')}
                      disabled={updating}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest px-4 py-2.5 font-label text-label-md text-light-error transition-colors hover:bg-light-error-container/40 disabled:opacity-60 dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-error"
                    >
                      <X size={18} aria-hidden="true" />
                      <span>Refuser</span>
                    </button>
                  </div>
                  <Link
                    to={`${gerantPath}/messages`}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-light-surface-container-low px-4 py-2 font-label text-label-sm text-light-primary transition-colors hover:bg-light-surface-container dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high"
                  >
                    <Mail size={17} aria-hidden="true" />
                    <span>Envoyer un message au voyageur</span>
                  </Link>
                </div>
              )}
            </div>
          ) : (
            <div className="p-gutter-lg text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Sélectionnez une demande pour voir le détail.
            </div>
          )}
        </aside>
      </div>
    </GerantPageFrame>
  );
}
