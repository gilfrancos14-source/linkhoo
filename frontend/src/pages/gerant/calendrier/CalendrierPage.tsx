import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BedDouble,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Lightbulb,
} from 'lucide-react';
import { useHomePath } from '../../../hooks/useHomePath';
import { useGerantChrome } from '../../../hooks/useGerantChrome';
import GerantPageFrame from '../../../components/gerant/chrome/GerantPageFrame';
import { fetchMyRooms, type Room } from '../../../data/rooms';
import { getReservations, statutLabels, type Reservation } from '../../../lib/reservations';

const DAY = 86_400_000;

type CalendarView = 'month' | 'week' | 'day';

const VIEW_OPTIONS: { id: CalendarView; label: string }[] = [
  { id: 'month', label: 'Mois' },
  { id: 'week', label: 'Semaine' },
  { id: 'day', label: 'Jour' },
];

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function isoOf(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function utcToIso(ts: number): string {
  const date = new Date(ts);
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function isoToTs(iso: string): number {
  const [year, month, day] = iso.split('-').map(Number);
  return Date.UTC(year, month - 1, day);
}

function diffDays(fromIso: string, toIso: string): number {
  return Math.round((isoToTs(toIso) - isoToTs(fromIso)) / DAY);
}

function formatShort(iso: string): string {
  if (!iso) return '';
  return new Date(isoToTs(iso)).toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    timeZone: 'UTC',
  });
}

function nightsOf(reservation: Reservation): number {
  const nights = diffDays(reservation.dateDebut, reservation.dateFin);
  return Number.isFinite(nights) && nights > 0 ? nights : 1;
}

function nightsLabel(count: number): string {
  return `${count} nuit${count > 1 ? 's' : ''}`;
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

function statutPillClass(statut: Reservation['statut']): string {
  if (statut === 'confirmee') return 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300';
  if (statut === 'annulee') return 'bg-red-100 text-red-600 dark:bg-red-900/40 dark:text-red-300';
  return 'bg-orange-100 text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container';
}

function barClass(reservation: Reservation, todayIso: string): string {
  const base = 'bar absolute inset-x-1 top-8 flex items-center justify-between gap-2 rounded-md px-2 py-1 text-[10px] font-medium ';
  if (reservation.statut === 'annulee') return base + 'b-no bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-200';
  if (reservation.statut === 'en_attente') return base + 'b-wait bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200';
  if (reservation.dateDebut <= todayIso && todayIso < reservation.dateFin) return base + 'b-stay bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-200';
  return base + 'b-ok bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-200';
}

export default function CalendrierPage() {
  const homePath = useHomePath();
  const chrome = useGerantChrome();
  const gerantPath = `${homePath}/gerant`;
  const reservationsPath = `${gerantPath}/reservations`;
  const demandesPath = `${reservationsPath}/demandes`;

  const today = new Date();
  const todayIso = isoOf(today);

  const [rooms, setRooms] = useState<Room[]>([]);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [selectedRoomId, setSelectedRoomId] = useState('');
  const [viewMode, setViewMode] = useState<CalendarView>('month');
  const [viewDate, setViewDate] = useState(() => new Date(Date.UTC(today.getFullYear(), today.getMonth(), 1)));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reservationsError, setReservationsError] = useState('');

  useEffect(() => {
    let alive = true;
    Promise.allSettled([fetchMyRooms(), getReservations()])
      .then(([roomsResult, reservationsResult]) => {
        if (!alive) return;

        if (roomsResult.status === 'fulfilled') {
          const roomItems = roomsResult.value;
          setRooms(roomItems);
          setSelectedRoomId((current) =>
            current && roomItems.some((room) => room.id === current) ? current : roomItems[0]?.id ?? '',
          );
        } else {
          setError('Impossible de charger vos chambres.');
        }

        if (reservationsResult.status === 'fulfilled') {
          setReservations(reservationsResult.value);
        } else {
          setReservationsError('Impossible de charger les réservations.');
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const selectedRoom = rooms.find((room) => room.id === selectedRoomId) ?? null;
  const roomReservations = reservations.filter((reservation) => reservation.roomId === selectedRoomId);

  const year = viewDate.getUTCFullYear();
  const month = viewDate.getUTCMonth();
  const anchorTs = Date.UTC(year, month, viewDate.getUTCDate());
  const anchorIso = utcToIso(anchorTs);
  const monthStartTs = Date.UTC(year, month, 1);
  const monthNextTs = Date.UTC(year, month + 1, 1);
  const monthStartIso = utcToIso(monthStartTs);
  const monthEndIso = utcToIso(monthNextTs - DAY);
  const monthLabel = new Date(monthStartTs)
    .toLocaleDateString('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .replace(/^./, (letter) => letter.toUpperCase());

  const firstWeekday = (new Date(monthStartTs).getUTCDay() + 6) % 7;
  const gridStartTs = monthStartTs - firstWeekday * DAY;
  const weekStartTs = anchorTs - ((new Date(anchorTs).getUTCDay() + 6) % 7) * DAY;
  const weekEndTs = weekStartTs + 6 * DAY;

  function buildWeek(startTs: number, dimOutsideMonth: boolean) {
    const startIso = utcToIso(startTs);
    const endIso = utcToIso(startTs + 6 * DAY);
    const days = Array.from({ length: 7 }, (_, dayIndex) => {
      const ts = startTs + dayIndex * DAY;
      const date = new Date(ts);
      const iso = utcToIso(ts);
      const dayNumber = date.getUTCDate();
      const inMonth = iso >= monthStartIso && iso <= monthEndIso;
      const isToday = iso === todayIso;
      const reserved = roomReservations.some(
        (reservation) =>
          reservation.statut !== 'annulee' &&
          reservation.dateDebut <= iso &&
          iso < reservation.dateFin,
      );
      return {
        iso,
        dayNumber,
        inMonth: dimOutsideMonth ? inMonth : true,
        isToday,
        available: (dimOutsideMonth ? inMonth : true) && !!selectedRoom?.disponible && !reserved,
      };
    });

    const bars = roomReservations
      .filter((reservation) => reservation.dateDebut <= endIso && reservation.dateFin >= startIso)
      .map((reservation) => {
        const start = reservation.dateDebut > startIso ? reservation.dateDebut : startIso;
        const end = reservation.dateFin < endIso ? reservation.dateFin : endIso;
        const colStart = diffDays(startIso, start) + 1;
        const span = Math.max(1, diffDays(start, end) + 1);
        return { reservation, colStart, span };
      });

    return { startIso, days, bars };
  }

  const weeks = Array.from({ length: 6 }, (_, weekIndex) =>
    buildWeek(gridStartTs + weekIndex * 7 * DAY, true),
  );
  const currentWeek = buildWeek(weekStartTs, false);

  const activeReservations = roomReservations.filter((reservation) => reservation.statut !== 'annulee');
  const periodStartTs = viewMode === 'month' ? monthStartTs : viewMode === 'week' ? weekStartTs : anchorTs;
  const periodNextTs =
    viewMode === 'month' ? monthNextTs : viewMode === 'week' ? weekStartTs + 7 * DAY : anchorTs + DAY;
  const periodStartIso = utcToIso(periodStartTs);
  const periodNextIso = utcToIso(periodNextTs);
  const periodEndIso = utcToIso(periodNextTs - DAY);
  const periodTotalNights = diffDays(periodStartIso, periodNextIso);
  const periodReservations = activeReservations.filter(
    (reservation) => reservation.dateDebut <= periodEndIso && reservation.dateFin >= periodStartIso,
  );
  const periodOccupiedNights = activeReservations.reduce((sum, reservation) => {
    const start = reservation.dateDebut > periodStartIso ? reservation.dateDebut : periodStartIso;
    const end = reservation.dateFin < periodNextIso ? reservation.dateFin : periodNextIso;
    const nights = diffDays(start, end);
    return sum + (Number.isFinite(nights) && nights > 0 ? nights : 0);
  }, 0);
  const periodAvailableNights = Math.max(0, periodTotalNights - periodOccupiedNights);
  const periodOccupancy = periodTotalNights > 0 ? Math.round((periodOccupiedNights / periodTotalNights) * 100) : 0;

  const todayReservations = activeReservations.filter(
    (reservation) => reservation.dateDebut <= todayIso && todayIso < reservation.dateFin,
  );
  const dayReservations = activeReservations.filter(
    (reservation) => reservation.dateDebut <= anchorIso && anchorIso < reservation.dateFin,
  );
  const dayStatusLabel = !selectedRoom
    ? 'Aucune chambre'
    : dayReservations.length > 0
      ? 'Réservé'
      : selectedRoom.disponible
        ? 'Disponible'
        : 'Indisponible';
  const dayStatusClass = !selectedRoom
    ? 'bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant'
    : dayReservations.length > 0
      ? 'bg-accent-orange-soft text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container'
      : selectedRoom.disponible
        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
        : 'bg-red-100 text-red-600 dark:bg-red-900/40 dark:text-red-300';

  const todayLabel = today.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  const dayLabel = new Date(anchorTs)
    .toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    .replace(/^./, (letter) => letter.toUpperCase());
  const weekLabel = `Du ${new Date(weekStartTs).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' })} au ${new Date(weekEndTs).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}`;
  const periodLabel = viewMode === 'month' ? monthLabel : viewMode === 'week' ? weekLabel : dayLabel;
  const periodPrevLabel =
    viewMode === 'month' ? 'Mois précédent' : viewMode === 'week' ? 'Semaine précédente' : 'Jour précédent';
  const periodNextLabel =
    viewMode === 'month' ? 'Mois suivant' : viewMode === 'week' ? 'Semaine suivante' : 'Jour suivant';
  const summaryTitle =
    viewMode === 'month' ? 'Résumé du mois' : viewMode === 'week' ? 'Résumé de la semaine' : 'Résumé du jour';

  function changePeriod(offset: number) {
    if (viewMode === 'month') {
      setViewDate(new Date(Date.UTC(year, month + offset, 1)));
    } else if (viewMode === 'week') {
      setViewDate(new Date(anchorTs + offset * 7 * DAY));
    } else {
      setViewDate(new Date(anchorTs + offset * DAY));
    }
  }

  function selectView(next: CalendarView) {
    if (next === 'month') {
      setViewDate(new Date(Date.UTC(year, month, 1)));
    } else if (viewMode === 'month') {
      const sameMonth = year === today.getFullYear() && month === today.getMonth();
      setViewDate(new Date(sameMonth ? Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) : anchorTs));
    }
    setViewMode(next);
  }

  function openDay(iso: string) {
    setViewDate(new Date(isoToTs(iso)));
    setViewMode('day');
  }

  return (
    <GerantPageFrame
      gerantPath={gerantPath}
      displayName={chrome.displayName}
      initials={chrome.initials}
      isVerified={chrome.gerant?.is_verified}
    >
      <div className="flex flex-col gap-gutter-sm">
        <nav aria-label="Fil d'Ariane" className="flex items-center gap-1.5 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          <Link to={gerantPath} className="transition-colors hover:text-light-primary dark:hover:text-dark-on-surface">Accueil</Link>
          <ChevronRight size={15} aria-hidden="true" />
          <Link to={reservationsPath} className="transition-colors hover:text-light-primary dark:hover:text-dark-on-surface">Réservations</Link>
          <ChevronRight size={15} aria-hidden="true" />
          <span className="font-label text-label-md text-light-primary dark:text-dark-on-surface">Calendrier</span>
        </nav>
        <div className="flex flex-col justify-between gap-gutter-md sm:flex-row sm:items-center">
          <div className="flex flex-col gap-1">
            <h1 className="text-balance font-headline text-display-lg-mobile text-light-primary dark:text-dark-on-surface sm:text-headline-lg">Calendrier des réservations</h1>
            <p className="text-pretty text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">Visualisez la disponibilité de vos chambres et gérez vos réservations en un coup d'œil.</p>
          </div>
          <Link to={demandesPath} className="inline-flex w-fit shrink-0 items-center justify-center gap-gutter-xs rounded-lg border border-light-outline-variant bg-light-surface-container-lowest px-4 py-2.5 font-label text-label-md text-light-primary transition-colors hover:border-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface">
            <CalendarDays size={18} aria-hidden="true" />Voir les demandes
          </Link>
        </div>
      </div>

      {error && <p role="alert" className="rounded-xl border border-light-error-container bg-light-error-container px-4 py-3 text-body-sm text-light-on-error-container dark:border-dark-error-container dark:bg-dark-error-container dark:text-dark-on-error-container">{error}</p>}
      {loading && !error && <p className="text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">Chargement de votre calendrier...</p>}
      {reservationsError && <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-body-sm text-amber-800 dark:border-amber-800/40 dark:bg-amber-900/20 dark:text-amber-200">{reservationsError}</p>}

      <div className="grid grid-cols-1 items-start gap-gutter-lg xl:grid-cols-[1fr_330px]">
        <div className="min-w-0 flex flex-col gap-gutter-md">
          <div className="grid gap-gutter-md lg:grid-cols-[1.1fr_1fr]">
            <div className="flex items-center gap-4 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md shadow-xs dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
              {selectedRoom?.img ? (
                <img src={selectedRoom.img} alt="" className="h-12 w-16 shrink-0 rounded-lg object-cover" />
              ) : (
                <span className="flex h-12 w-16 shrink-0 items-center justify-center rounded-lg bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant"><BedDouble size={20} aria-hidden="true" /></span>
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate font-label text-label-lg text-light-primary dark:text-dark-on-surface">{selectedRoom?.title ?? 'Aucune chambre'}</span>
                <span className="mt-1 block text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {selectedRoom ? `${[selectedRoom.quartier, selectedRoom.ville].filter(Boolean).join(', ')} · ${selectedRoom.chambres} chambre${selectedRoom.chambres > 1 ? 's' : ''}` : 'Ajoutez une chambre pour afficher son calendrier.'}
                </span>
              </span>
              <select
                aria-label="Choisir une chambre"
                value={selectedRoomId}
                onChange={(event) => setSelectedRoomId(event.target.value)}
                disabled={rooms.length === 0}
                className="max-w-[11rem] rounded-lg border border-light-outline-variant bg-light-surface-container-low px-2 py-1.5 text-body-sm text-light-on-surface focus:border-accent-orange focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
              >
                {rooms.length === 0 && <option value="">Aucune chambre</option>}
                {rooms.map((room) => <option key={room.id} value={room.id}>{room.title}</option>)}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md shadow-xs dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
              <div className="flex items-center gap-3">
                <button type="button" onClick={() => changePeriod(-1)} aria-label={periodPrevLabel} className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-light-outline-variant bg-light-surface-container-low text-light-primary transition-colors hover:border-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface">
                  <ChevronLeft size={18} aria-hidden="true" />
                </button>
                <p className="min-w-[9.5rem] text-center font-headline text-title-md text-light-primary dark:text-dark-on-surface">{periodLabel}</p>
                <button type="button" onClick={() => changePeriod(1)} aria-label={periodNextLabel} className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-light-outline-variant bg-light-surface-container-low text-light-primary transition-colors hover:border-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface">
                  <ChevronRight size={18} aria-hidden="true" />
                </button>
              </div>
              <div className="flex rounded-lg border border-light-outline-variant bg-light-surface-container-low p-0.5 dark:border-dark-outline-variant dark:bg-dark-surface-container" role="group" aria-label="Vue">
                {VIEW_OPTIONS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={viewMode === option.id}
                    onClick={() => selectView(option.id)}
                    className={`rounded-md px-3 py-1.5 font-label text-label-sm transition-colors ${viewMode === option.id ? 'bg-accent-orange text-light-primary' : 'text-light-on-surface-variant hover:text-light-primary dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface'}`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <section className="rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md shadow-xs dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
            {rooms.length === 0 && (
              <p className="mb-4 rounded-lg bg-light-surface-container-low p-3 text-body-sm text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant">
                Aucune chambre enregistrée. Ajoutez une chambre pour visualiser ses réservations dans le calendrier.
              </p>
            )}

            {viewMode === 'day' ? (
              <div className="p-1">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="font-headline text-title-lg text-light-primary dark:text-dark-on-surface">{dayLabel}</h2>
                    <p className="mt-1 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{selectedRoom ? selectedRoom.title : 'Aucune chambre sélectionnée'}</p>
                  </div>
                  <span className={`rounded-full px-3 py-1 font-label text-label-sm ${dayStatusClass}`}>{dayStatusLabel}</span>
                </div>
                <div className="mt-5 space-y-3">
                  {dayReservations.length === 0 ? (
                    <p className="rounded-lg bg-light-surface-container-low p-4 text-body-sm text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant">Aucune réservation pour cette date.</p>
                  ) : (
                    dayReservations.map((reservation) => (
                      <Link key={reservation.id} to={demandesPath} className="flex flex-wrap items-center gap-3 rounded-xl border border-light-outline-variant p-3 transition-colors hover:bg-light-surface-container-low dark:border-dark-outline-variant dark:hover:bg-dark-surface-container">
                        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-light-primary font-label text-label-sm text-light-on-primary dark:bg-accent-orange dark:text-light-primary">{initialsOf(reservation.clientName)}</span>
                        <div className="min-w-0 flex-1">
                          <p className="font-label text-label-md text-light-primary dark:text-dark-on-surface">{reservation.clientName}</p>
                          <p className="mt-1 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            {formatShort(reservation.dateDebut)} → {formatShort(reservation.dateFin)} · {nightsLabel(nightsOf(reservation))} · {reservation.roomTitle}
                          </p>
                        </div>
                        <span className={`rounded-full px-2 py-0.5 font-label text-label-sm ${statutPillClass(reservation.statut)}`}>{statutLabels[reservation.statut]}</span>
                      </Link>
                    ))
                  )}
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <div className="min-w-[760px]">
                  <div className="grid grid-cols-7 border-b border-light-outline-variant py-3 text-center font-label text-label-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:text-dark-on-surface-variant">
                    <span>Lundi</span><span>Mardi</span><span>Mercredi</span><span>Jeudi</span><span>Vendredi</span><span>Samedi</span><span>Dimanche</span>
                  </div>

                  {(viewMode === 'month' ? weeks : [currentWeek]).map((week) => (
                    <div className="week relative grid grid-cols-7 border-b border-light-outline-variant last:border-b-0 dark:border-dark-outline-variant" key={week.startIso}>
                      {week.days.map((day) => (
                        <button
                          type="button"
                          key={day.iso}
                          onClick={() => openDay(day.iso)}
                          aria-label={`Voir le détail du ${day.iso}`}
                          className={`day min-h-[96px] border-r border-light-outline-variant p-2 text-left align-top transition-colors hover:bg-light-surface-container-low last:border-r-0 dark:border-dark-outline-variant dark:hover:bg-dark-surface-container ${day.inMonth ? '' : 'mut opacity-45'} ${day.isToday ? 'today bg-accent-orange-soft/30 dark:bg-dark-secondary-container/20' : ''}`}
                        >
                          {day.isToday ? (
                            <b className="inline-grid h-7 w-7 place-items-center rounded-full bg-accent-orange text-label-sm font-semibold text-light-primary">{day.dayNumber}</b>
                          ) : (
                            <span className="inline-grid h-7 w-7 place-items-center font-label text-label-sm text-light-primary dark:text-dark-on-surface">{day.dayNumber}</span>
                          )}
                          {day.available && <span className="avail mt-2 block text-[10px] font-medium text-emerald-600 dark:text-emerald-400">Disponible</span>}
                        </button>
                      ))}
                      {week.bars.length > 0 && (
                        <div className="ov pointer-events-none absolute inset-x-0 bottom-2 top-10 grid grid-cols-7 gap-1 px-1">
                          {week.bars.map(({ reservation, colStart, span }) => (
                            <Link
                              key={`${week.startIso}-${reservation.id}`}
                              to={demandesPath}
                              className={`${barClass(reservation, todayIso)} pointer-events-auto static`}
                              style={{ gridColumn: `${colStart} / span ${span}` }}
                            >
                              <span className="min-w-0 truncate"><b className="font-semibold">{reservation.clientName}</b> <small className="opacity-80">{nightsLabel(nightsOf(reservation))}</small></span>
                            </Link>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <ul className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 px-2 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              <li className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full bg-emerald-500"></span>Confirmée</li>
              <li className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full bg-amber-400"></span>En attente</li>
              <li className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full bg-red-500"></span>Refusée</li>
              <li className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full bg-blue-500"></span>En séjour</li>
            </ul>
          </section>
        </div>

        <aside className="flex flex-col gap-gutter-md">
          <section className="rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md shadow-xs dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
            <h2 className="mb-4 font-headline text-title-md text-light-primary dark:text-dark-on-surface">{summaryTitle}</h2>
            <div className="grid grid-cols-2 gap-3">
              <div className="tile rounded-xl border border-light-outline-variant bg-light-surface-container-low p-3 dark:border-dark-outline-variant dark:bg-dark-surface-container">
                <p className="font-headline text-title-lg text-light-primary dark:text-dark-on-surface">{periodReservations.length}</p>
                <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Réservations</p>
              </div>
              <div className="tile rounded-xl border border-light-outline-variant bg-light-surface-container-low p-3 dark:border-dark-outline-variant dark:bg-dark-surface-container">
                <p className="font-headline text-title-lg text-light-primary dark:text-dark-on-surface">{periodOccupiedNights}</p>
                <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Nuits occupées</p>
              </div>
              <div className="tile rounded-xl border border-light-outline-variant bg-light-surface-container-low p-3 dark:border-dark-outline-variant dark:bg-dark-surface-container">
                <p className="font-headline text-title-lg text-light-primary dark:text-dark-on-surface">{periodAvailableNights}</p>
                <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Nuits disponibles</p>
              </div>
              <div className="tile rounded-xl border border-light-outline-variant bg-light-surface-container-low p-3 dark:border-dark-outline-variant dark:bg-dark-surface-container">
                <p className="font-headline text-title-lg text-light-primary dark:text-dark-on-surface">{periodOccupancy}%</p>
                <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Taux d’occupation</p>
              </div>
            </div>
          </section>

          <section className="flex gap-3 rounded-xl border border-accent-orange/20 bg-accent-orange-soft p-4 dark:border-dark-outline-variant dark:bg-dark-secondary-container">
            <Lightbulb size={20} className="shrink-0 text-light-on-secondary-container dark:text-accent-orange" aria-hidden="true" />
            <div>
              <p className="font-label text-label-md text-light-on-secondary-container dark:text-dark-on-secondary-container">Astuce</p>
              <p className="mt-1 text-body-sm text-light-on-secondary-container/90 dark:text-dark-on-secondary-container/90">Cliquez sur une date pour voir les détails des réservations et gérer vos disponibilités.</p>
            </div>
          </section>

          <section className="rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md shadow-xs dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
            <h2 className="flex items-center gap-2 font-headline text-title-md text-light-primary dark:text-dark-on-surface"><CalendarDays size={18} aria-hidden="true" />Aujourd'hui</h2>
            <p className="mt-2 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{todayLabel}</p>
            <h3 className="mb-3 mt-4 font-label text-label-md text-light-primary dark:text-dark-on-surface">Réservations du jour</h3>
            {todayReservations.length === 0 && <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Aucune réservation aujourd'hui{selectedRoom ? ` pour ${selectedRoom.title}` : ''}.</p>}
            {todayReservations.map((reservation) => (
              <div key={reservation.id} className="mt-3 flex items-center gap-3 rounded-xl border border-light-outline-variant p-3 first:mt-0 dark:border-dark-outline-variant">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-light-primary font-label text-label-sm text-light-on-primary dark:bg-accent-orange dark:text-light-primary">{initialsOf(reservation.clientName)}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-label text-label-md text-light-primary dark:text-dark-on-surface">{reservation.clientName}</p>
                  <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{nightsLabel(nightsOf(reservation))} · {formatShort(reservation.dateDebut)} → {formatShort(reservation.dateFin)}</p>
                </div>
                <span className={`shrink-0 rounded-full px-2 py-0.5 font-label text-label-sm ${statutPillClass(reservation.statut)}`}>{statutLabels[reservation.statut]}</span>
              </div>
            ))}
            <Link to={demandesPath} className="mt-4 inline-flex items-center gap-2 font-label text-label-md text-light-on-secondary-container transition-colors hover:text-accent-orange dark:text-accent-orange">
              Voir toutes les réservations <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </section>
        </aside>
      </div>
    </GerantPageFrame>
  );
}
