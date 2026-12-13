import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BedDouble,
  Building2,
  Calendar,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  Crown,
  Hand,
  Home,
  Inbox,
  MapPin,
  MessageSquare,
  Plus,
  ShieldCheck,
  Wallet,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { useGerantChrome } from '../../../hooks/useGerantChrome';
import { useHomePath } from '../../../hooks/useHomePath';
import { useMarket } from '../../../contexts/MarketContext';
import { formatPrice } from '../../../lib/roomDisplay';
import { statutLabels, type Reservation } from '../../../lib/reservations';
import type { Room } from '../../../data/rooms';
import GerantPageFrame from '../../../components/gerant/chrome/GerantPageFrame';
import { useDashboardData } from './useDashboardData';

const ROOM_GRADIENTS = [
  'from-sky-300 to-amber-200',
  'from-orange-200 to-rose-300',
  'from-amber-200 to-orange-400',
];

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

function formatDay(iso: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
}

function nightsOf(reservation: Reservation): number {
  const start = Date.parse(reservation.dateDebut);
  const end = Date.parse(reservation.dateFin);
  if (Number.isNaN(start) || Number.isNaN(end)) return reservation.dureeNombre;
  const nights = Math.round((end - start) / 86_400_000);
  return Number.isFinite(nights) && nights > 0 ? nights : 1;
}

function statutPill(statut: Reservation['statut']): string {
  if (statut === 'confirmee')
    return 'bg-success-container text-on-success-container dark:bg-dark-surface-container-high dark:text-success-container';
  if (statut === 'annulee')
    return 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container';
  return 'bg-accent-orange-soft text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container';
}

interface StatCardProps {
  label: string;
  value: string;
  helper: string;
  icon: LucideIcon;
  iconClass: string;
  barClass: string;
  share: number;
}

function StatCard({ label, value, helper, icon: Icon, iconClass, barClass, share }: StatCardProps) {
  return (
    <article className="flex h-full flex-col justify-between gap-gutter-md rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg shadow-sm transition-shadow duration-state-change hover:shadow-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
      <header className="flex items-center justify-between gap-gutter-sm">
        <h2 className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {label}
        </h2>
        <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${iconClass}`}>
          <Icon size={20} aria-hidden="true" />
        </div>
      </header>
      <div className="flex flex-col gap-gutter-sm">
        <p className="font-headline text-display-lg tabular-nums text-light-primary dark:text-dark-on-surface">
          {value}
        </p>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-light-surface-container dark:bg-dark-surface-container-high">
          <div
            className={`h-full rounded-full ${barClass}`}
            style={{ width: `${Math.max(0, Math.min(100, share))}%` }}
          />
        </div>
        <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {helper}
        </p>
      </div>
    </article>
  );
}

export default function DashboardPage() {
  const homePath = useHomePath();
  const { market } = useMarket();
  const chrome = useGerantChrome();

  const gerantPath = `${homePath}/gerant`;
  const chambresPath = `${gerantPath}/chambres`;
  const demandesPath = `${gerantPath}/reservations/demandes`;
  const calendrierPath = `${gerantPath}/reservations/calendrier`;
  const messagesPath = `${gerantPath}/messages/boite-reception`;
  const reversementsPath = `${gerantPath}/reversements`;
  const verificationPath = `${gerantPath}/verification`;
  const premiumPath = `${gerantPath}/premium`;

  const data = useDashboardData(chrome.gerant?.market ?? market);

  const firstName = chrome.gerant?.prenom?.trim() || chrome.gerant?.nom?.trim() || 'Gérant';
  const todayLabel = new Date().toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  const roomsById = useMemo(
    () => new Map(data.rooms.map((room) => [room.id, room])),
    [data.rooms],
  );

  const currency = data.payoutBalance?.currency ?? 'XOF';
  const money = (value: number | undefined) => `${formatPrice(value ?? 0)} ${currency}`;

  return (
    <GerantPageFrame
      gerantPath={gerantPath}
      displayName={chrome.displayName}
      initials={chrome.initials}
      isVerified={chrome.gerant?.is_verified}
    >
            <section className="flex flex-col justify-between gap-gutter-sm sm:flex-row sm:items-end">
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-gutter-sm">
                  <h1 className="text-balance font-headline text-display-lg-mobile text-light-primary dark:text-dark-on-surface sm:text-headline-lg">
                    Bonjour {firstName}
                  </h1>
                  <Hand
                    size={28}
                    className="text-accent-orange"
                    aria-hidden="true"
                  />
                </div>
                <p className="text-pretty text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Voici un aperçu de votre activité sur Linkehoo.
                </p>
                {(data.loading || data.roomsError) && (
                  <p
                    role={data.roomsError ? 'alert' : undefined}
                    className={`text-body-sm ${
                      data.roomsError
                        ? 'text-light-error dark:text-dark-error'
                        : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
                    }`}
                  >
                    {data.roomsError || 'Chargement de votre activité...'}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-gutter-sm self-start rounded-md border border-light-outline-variant bg-light-surface-container-lowest px-3.5 py-2 dark:border-dark-outline-variant dark:bg-dark-surface-container-low sm:self-auto">
                <Calendar size={18} className="text-accent-orange" aria-hidden="true" />
                <div className="flex flex-col">
                  <span className="text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Aujourd&apos;hui
                  </span>
                  <span className="font-label text-label-md tabular-nums text-light-primary dark:text-dark-on-surface">
                    {todayLabel}
                  </span>
                </div>
              </div>
            </section>

            <div className="grid grid-cols-1 items-start gap-gutter-lg xl:grid-cols-12">
              <div className="flex flex-col gap-gutter-lg xl:col-span-8">
                <section
                  aria-label="Indicateurs clés"
                  className="grid grid-cols-1 items-stretch gap-gutter-md sm:grid-cols-3"
                >
                  <StatCard
                    label="Chambres enregistrées"
                    value={data.loading ? '…' : String(data.totalRooms)}
                    helper={data.loading ? 'Chargement…' : data.totalRooms > 0 ? 'Toutes vos annonces' : 'Aucune annonce'}
                    icon={BedDouble}
                    iconClass="bg-midnight-blue-soft text-light-primary dark:bg-dark-surface-container-high dark:text-dark-primary"
                    barClass="bg-light-primary dark:bg-dark-primary"
                    share={data.totalRooms > 0 ? 100 : 0}
                  />
                  <StatCard
                    label="Chambres disponibles"
                    value={data.loading ? '…' : String(data.availableRooms)}
                    helper={data.loading ? 'Chargement…' : `${data.availableShare}% du parc`}
                    icon={CheckCircle2}
                    iconClass="bg-success-container text-on-success-container dark:bg-dark-surface-container-high dark:text-success-container"
                    barClass="bg-success"
                    share={data.availableShare}
                  />
                  <StatCard
                    label="Chambres occupées"
                    value={data.loading ? '…' : String(data.occupiedRooms)}
                    helper={data.loading ? 'Chargement…' : `${data.occupiedShare}% du parc`}
                    icon={Home}
                    iconClass="bg-accent-orange-soft text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container"
                    barClass="bg-accent-orange"
                    share={data.occupiedShare}
                  />
                </section>

                <article className="flex flex-col justify-between gap-gutter-md rounded-xl border border-transparent bg-light-primary p-gutter-lg text-light-on-primary shadow-md dark:border-dark-outline-variant dark:bg-dark-surface-container sm:flex-row sm:items-center">
                  <div className="flex items-center gap-gutter-md">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-light-primary-container text-accent-orange dark:bg-dark-surface-container-high">
                      <Wallet size={26} aria-hidden="true" />
                    </div>
                    <div className="flex flex-col gap-1">
                      <span className="font-label text-label-md uppercase tracking-wider text-light-on-primary-container">
                        Solde disponible
                      </span>
                      <p className="font-headline text-display-lg tabular-nums text-light-on-primary">
                        {data.balanceLoading ? (
                          '…'
                        ) : data.balanceError ? (
                          '—'
                        ) : (
                          money(data.payoutBalance?.available)
                        )}
                      </p>
                      <div className="flex flex-wrap items-center gap-gutter-md text-body-sm tabular-nums text-light-on-primary-container">
                        {data.balanceError ? (
                          <span>Solde momentanément indisponible — voir Reversements.</span>
                        ) : (
                          <>
                            <span>En cours : {money(data.payoutBalance?.pending)}</span>
                            <span aria-hidden="true">·</span>
                            <span>Déjà versé : {money(data.payoutBalance?.paid)}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  <Link
                    to={reversementsPath}
                    aria-label="Retirer le solde disponible"
                    className="inline-flex shrink-0 items-center justify-center gap-gutter-sm self-start rounded-md bg-accent-orange px-5 py-2.5 font-label text-label-lg text-light-primary transition-colors duration-state-change hover:bg-light-secondary hover:text-light-on-primary sm:self-center"
                  >
                    <span>Retirer</span>
                    <ArrowRight size={18} aria-hidden="true" />
                  </Link>
                </article>

                <section className="flex flex-col gap-gutter-md rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg shadow-sm dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <div className="flex items-center gap-gutter-sm">
                      <Building2 size={20} className="text-accent-orange" aria-hidden="true" />
                      <h2 className="font-headline text-title-lg text-light-primary dark:text-dark-on-surface">
                        Catégories de vos chambres
                      </h2>
                    </div>
                    <Link
                      to={chambresPath}
                      className="inline-flex shrink-0 items-center gap-1 font-label text-label-md text-light-on-secondary-container transition-colors hover:text-light-primary dark:text-dark-secondary dark:hover:text-dark-on-surface"
                    >
                      <span>Voir tout</span>
                      <ArrowRight size={16} aria-hidden="true" />
                    </Link>
                  </div>

                  {data.categoryEntries.length === 0 ? (
                    <p className="rounded-lg bg-light-surface-container-low px-4 py-5 text-body-sm text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant">
                      Aucune catégorie pour le moment. Ajoutez une chambre pour commencer.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 gap-gutter-sm sm:grid-cols-2">
                      {data.categoryEntries.map((entry) => (
                        <Link
                          key={entry.id}
                          to={`${chambresPath}?category=${encodeURIComponent(entry.id)}`}
                          className="flex items-center justify-between gap-gutter-md rounded-lg border border-light-outline-variant bg-light-surface-container-low px-4 py-3.5 transition-colors duration-state-change hover:border-accent-orange hover:bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container dark:hover:bg-dark-surface-container-high"
                        >
                          <div className="flex min-w-0 items-center gap-gutter-sm">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-midnight-blue-soft text-light-primary dark:bg-dark-surface-container-high dark:text-dark-primary">
                              <Building2 size={20} aria-hidden="true" />
                            </div>
                            <div className="flex min-w-0 flex-col">
                              <span className="truncate font-label text-label-lg text-light-primary dark:text-dark-on-surface">
                                {entry.title}
                              </span>
                              <span className="text-body-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                {entry.available} annonce{entry.available > 1 ? 's' : ''} active
                                {entry.available > 1 ? 's' : ''}
                              </span>
                            </div>
                          </div>
                          <span className="inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-accent-orange-soft px-2 font-label text-label-sm tabular-nums text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container">
                            {entry.count}
                          </span>
                        </Link>
                      ))}
                    </div>
                  )}
                </section>

                <div className="grid grid-cols-1 items-stretch gap-gutter-md md:grid-cols-2">
                  <section className="flex h-full flex-col gap-gutter-md rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg shadow-sm dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
                    <div className="flex items-center justify-between gap-gutter-sm">
                      <div className="flex items-center gap-gutter-sm">
                        <BedDouble size={20} className="text-accent-orange" aria-hidden="true" />
                        <h2 className="font-headline text-title-lg text-light-primary dark:text-dark-on-surface">
                          Chambres récentes
                        </h2>
                      </div>
                      <Link
                        to={chambresPath}
                        className="inline-flex shrink-0 items-center gap-1 font-label text-label-md text-light-on-secondary-container transition-colors hover:text-light-primary dark:text-dark-secondary dark:hover:text-dark-on-surface"
                      >
                        <span>Voir toutes</span>
                        <ArrowRight size={16} aria-hidden="true" />
                      </Link>
                    </div>

                    <div className="flex flex-1 flex-col gap-gutter-sm">
                      {data.loading && (
                        <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          Chargement de vos chambres...
                        </p>
                      )}
                      {!data.loading && data.recentRooms.length === 0 && (
                        <div className="flex flex-1 flex-col items-center justify-center gap-gutter-sm rounded-lg bg-light-surface-container-low px-4 py-8 text-center dark:bg-dark-surface-container">
                          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-midnight-blue-soft text-light-primary dark:bg-dark-surface-container-high dark:text-dark-primary">
                            <BedDouble size={24} aria-hidden="true" />
                          </div>
                          <p className="font-label text-label-lg text-light-primary dark:text-dark-on-surface">
                            Aucune chambre enregistrée
                          </p>
                          <p className="max-w-xs text-pretty text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            Ajoutez votre première annonce pour la voir apparaître ici.
                          </p>
                        </div>
                      )}
                      {data.recentRooms.map((room: Room, index) => {
                        const roomTitle =
                          room.categoryTitle ||
                          data.categories.find((category) => category.id === room.category)?.title ||
                          room.category;
                        const location = [room.quartier, room.ville, room.pays]
                          .filter(Boolean)
                          .join(', ');
                        return (
                          <Link
                            key={room.id}
                            to={`${chambresPath}/${room.id}/modifier`}
                            className="flex flex-col gap-gutter-sm rounded-lg border border-light-outline-variant bg-light-surface-container-low p-3 transition-colors duration-state-change hover:border-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container"
                          >
                            <div className="relative overflow-hidden rounded-md">
                              {room.img ? (
                                <img
                                  src={room.img}
                                  alt={room.alt || room.title}
                                  className="h-36 w-full object-cover"
                                  loading="lazy"
                                />
                              ) : (
                                <div
                                  className={`h-36 w-full bg-gradient-to-br ${ROOM_GRADIENTS[index % ROOM_GRADIENTS.length]}`}
                                  aria-hidden="true"
                                />
                              )}
                              <span className="absolute right-2.5 top-2.5 inline-flex items-center gap-1.5 rounded-full bg-success-container px-2.5 py-1 font-label text-label-sm text-on-success-container shadow-sm">
                                <span
                                  className={`h-1.5 w-1.5 rounded-full ${
                                    room.disponible ? 'bg-success' : 'bg-accent-orange'
                                  }`}
                                  aria-hidden="true"
                                />
                                {room.disponible ? 'Disponible' : 'Occupée'}
                              </span>
                            </div>

                            <div className="flex items-start justify-between gap-gutter-sm pt-1">
                              <div className="flex min-w-0 flex-col">
                                <span className="truncate font-headline text-title-md text-light-primary dark:text-dark-on-surface">
                                  {room.title}
                                </span>
                                <span className="flex items-center gap-1 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                  <MapPin size={14} className="text-accent-orange" aria-hidden="true" />
                                  <span className="truncate">{location || '—'}</span>
                                </span>
                              </div>
                              <span className="inline-flex shrink-0 items-center rounded-full bg-midnight-blue-soft px-2.5 py-1 font-label text-label-sm text-light-primary dark:bg-dark-surface-container-high dark:text-dark-primary">
                                {roomTitle}
                              </span>
                            </div>
                          </Link>
                        );
                      })}
                    </div>
                  </section>

                  <section className="flex h-full flex-col gap-gutter-md rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg shadow-sm dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
                    <div className="flex items-center justify-between gap-gutter-sm">
                      <div className="flex items-center gap-gutter-sm">
                        <CalendarDays size={20} className="text-accent-orange" aria-hidden="true" />
                        <h2 className="font-headline text-title-lg text-light-primary dark:text-dark-on-surface">
                          Dernières demandes
                        </h2>
                      </div>
                      <Link
                        to={demandesPath}
                        className="inline-flex shrink-0 items-center gap-1 font-label text-label-md text-light-on-secondary-container transition-colors hover:text-light-primary dark:text-dark-secondary dark:hover:text-dark-on-surface"
                      >
                        <span>Voir tout</span>
                        <ArrowRight size={16} aria-hidden="true" />
                      </Link>
                    </div>

                    {data.reservationsError && (
                      <p className="text-body-sm text-light-error dark:text-dark-error">
                        {data.reservationsError}
                      </p>
                    )}

                    {!data.reservationsError && data.loading && (
                      <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        Chargement des demandes...
                      </p>
                    )}

                    {!data.reservationsError &&
                      !data.loading &&
                      data.recentReservations.length === 0 && (
                        <div className="flex flex-1 flex-col items-center justify-center gap-gutter-sm rounded-lg bg-light-surface-container-low px-4 py-8 text-center dark:bg-dark-surface-container">
                          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-midnight-blue-soft text-light-primary dark:bg-dark-surface-container-high dark:text-dark-primary">
                            <Inbox size={24} aria-hidden="true" />
                          </div>
                          <div className="flex max-w-xs flex-col gap-1">
                            <p className="font-label text-label-lg text-light-primary dark:text-dark-on-surface">
                              Aucune demande en attente
                            </p>
                            <p className="text-pretty text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                              Vos prochaines demandes de réservation apparaîtront ici dès qu&apos;un
                              voyageur réservera.
                            </p>
                          </div>
                        </div>
                      )}

                    {!data.reservationsError && data.recentReservations.length > 0 && (
                      <ul className="flex flex-1 flex-col divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                        {data.recentReservations.map((reservation) => {
                          const room = roomsById.get(reservation.roomId);
                          const nights = nightsOf(reservation);
                          return (
                            <li
                              key={reservation.id}
                              className="flex items-center gap-gutter-sm py-3"
                            >
                              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-midnight-blue-soft font-label text-label-md text-light-primary dark:bg-dark-surface-container-high dark:text-dark-primary">
                                {initialsOf(reservation.clientName)}
                              </span>
                              <div className="min-w-0 flex-1">
                                <p className="truncate font-label text-label-md text-light-primary dark:text-dark-on-surface">
                                  {reservation.clientName}
                                </p>
                                <p className="truncate text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                  {formatDay(reservation.createdAt)} · {nights} nuit
                                  {nights > 1 ? 's' : ''} ·{' '}
                                  {room
                                    ? room.categoryTitle || room.category
                                    : reservation.roomTitle}
                                </p>
                              </div>
                              <span
                                className={`shrink-0 rounded-full px-2.5 py-1 font-label text-label-sm ${statutPill(reservation.statut)}`}
                              >
                                {statutLabels[reservation.statut]}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </section>
                </div>

                <section className="flex flex-col justify-between gap-gutter-md rounded-xl border border-accent-orange/30 bg-accent-orange-soft p-gutter-lg dark:border-accent-orange/40 dark:bg-dark-surface-container md:flex-row md:items-center">
                  <div className="flex items-start gap-gutter-md sm:items-center">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-accent-orange text-light-primary">
                      <Crown size={24} aria-hidden="true" />
                    </div>
                    <div className="flex flex-col gap-1">
                      <h2 className="text-balance font-headline text-title-lg text-light-primary dark:text-dark-on-surface">
                        Votre activité, plus de visibilité !
                      </h2>
                      <p className="text-pretty text-body-md text-light-on-secondary-container dark:text-dark-on-surface-variant">
                        Avec le Premium, bénéficiez d&apos;un meilleur positionnement, plus de
                        réservations et d&apos;outils avancés.
                      </p>
                    </div>
                  </div>

                  <Link
                    to={premiumPath}
                    className="inline-flex shrink-0 items-center justify-center gap-gutter-sm self-start rounded-md bg-light-primary px-5 py-2.5 font-label text-label-lg text-light-on-primary transition-colors duration-state-change hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-orange dark:bg-accent-orange dark:text-light-primary dark:hover:bg-light-secondary md:self-center"
                  >
                    <span>Découvrir le Premium</span>
                    <ArrowRight size={18} aria-hidden="true" />
                  </Link>
                </section>
              </div>

              <aside
                aria-label="Actions rapides"
                className="flex flex-col gap-gutter-md rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg shadow-sm dark:border-dark-outline-variant dark:bg-dark-surface-container-low xl:col-span-4"
              >
                <div className="flex items-center gap-gutter-sm">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-accent-orange-soft text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container">
                    <Zap size={18} aria-hidden="true" />
                  </div>
                  <h2 className="font-headline text-title-lg text-light-primary dark:text-dark-on-surface">
                    Actions rapides
                  </h2>
                </div>

                <div className="grid grid-cols-1 gap-gutter-sm sm:grid-cols-2 xl:grid-cols-1">
                  <Link
                    to={`${chambresPath}/ajouter`}
                    className="flex items-center gap-gutter-sm rounded-lg bg-accent-orange p-3.5 text-light-primary shadow-sm transition-colors duration-state-change hover:bg-light-secondary hover:text-light-on-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary"
                  >
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-light-primary text-accent-orange">
                      <Plus size={22} aria-hidden="true" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className="font-label text-label-lg leading-snug">Ajouter une chambre</h3>
                      <p className="text-body-sm opacity-90">Assistant en 4 étapes</p>
                    </div>
                    <ArrowRight size={18} className="shrink-0" aria-hidden="true" />
                  </Link>

                  <Link
                    to={calendrierPath}
                    className="flex items-center gap-gutter-sm rounded-lg border border-light-outline-variant bg-light-surface-container-low p-3.5 transition-colors duration-state-change hover:border-accent-orange hover:bg-light-surface-container-lowest hover:shadow-sm dark:border-dark-outline-variant dark:bg-dark-surface-container dark:hover:bg-dark-surface-container-high"
                  >
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-midnight-blue-soft text-light-primary dark:bg-dark-surface-container-high dark:text-dark-primary">
                      <CalendarDays size={20} aria-hidden="true" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className="font-label text-label-lg leading-snug text-light-primary dark:text-dark-on-surface">
                        Voir mes réservations
                      </h3>
                      <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        Planning de vos séjours
                      </p>
                    </div>
                    <ChevronRight
                      size={18}
                      className="shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant"
                      aria-hidden="true"
                    />
                  </Link>

                  <Link
                    to={messagesPath}
                    className="flex items-center gap-gutter-sm rounded-lg border border-light-outline-variant bg-light-surface-container-low p-3.5 transition-colors duration-state-change hover:border-accent-orange hover:bg-light-surface-container-lowest hover:shadow-sm dark:border-dark-outline-variant dark:bg-dark-surface-container dark:hover:bg-dark-surface-container-high"
                  >
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-midnight-blue-soft text-light-primary dark:bg-dark-surface-container-high dark:text-dark-primary">
                      <MessageSquare size={20} aria-hidden="true" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className="font-label text-label-lg leading-snug text-light-primary dark:text-dark-on-surface">
                        Voir mes messages
                      </h3>
                      <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        Lire et répondre
                      </p>
                    </div>
                    <ChevronRight
                      size={18}
                      className="shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant"
                      aria-hidden="true"
                    />
                  </Link>

                  <Link
                    to={verificationPath}
                    className="flex items-center gap-gutter-sm rounded-lg border border-light-outline-variant bg-light-surface-container-low p-3.5 transition-colors duration-state-change hover:border-accent-orange hover:bg-light-surface-container-lowest hover:shadow-sm dark:border-dark-outline-variant dark:bg-dark-surface-container dark:hover:bg-dark-surface-container-high"
                  >
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-midnight-blue-soft text-light-primary dark:bg-dark-surface-container-high dark:text-dark-primary">
                      <ShieldCheck size={20} aria-hidden="true" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className="font-label text-label-lg leading-snug text-light-primary dark:text-dark-on-surface">
                        {chrome.gerant?.is_verified ? 'Compte vérifié' : 'Vérifier mon compte'}
                      </h3>
                      <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {chrome.gerant?.is_verified
                          ? 'Statut confirmé'
                          : 'Obtenir le statut vérifié'}
                      </p>
                    </div>
                    <ChevronRight
                      size={18}
                      className="shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant"
                      aria-hidden="true"
                    />
                  </Link>
                </div>
              </aside>
            </div>
    </GerantPageFrame>
  );
}
