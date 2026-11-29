import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useHomePath } from '../../hooks/useHomePath';
import { useGerantChrome } from '../../hooks/useGerantChrome';
import { useGerantTheme } from '../../hooks/useGerantTheme';
import GerantLogoutButton from '../../components/GerantLogoutButton';
import GerantSidebar from '../../components/gerant/GerantSidebar';
import GerantNotifications from '../../components/gerant/GerantNotifications';
import GerantThemeToggle from '../../components/gerant/GerantThemeToggle';
import { fetchMyRooms, type Room } from '../../data/rooms';
import { fetchCategoriesByMarket, type Category } from '../../data/categories';
import { getReservations, statutLabels, type Reservation } from '../../lib/reservations';
import { apiPayouts, type PayoutBalanceData } from '../../lib/api';
import { formatPrice } from '../../lib/roomDisplay';
import '../../styles/gerant-dark.css';



function Icon({ id, className = 'i' }: { id: string; className?: string }) {
  return (
    <svg className={className} aria-hidden="true">
      <use href={`#${id}`} />
    </svg>
  );
}

const ROOM_GRADIENTS = [
  'from-sky-300 to-amber-200',
  'from-orange-200 to-rose-300',
  'from-amber-200 to-orange-400',
  'from-sky-400 to-slate-300',
  'from-emerald-500 to-sky-400',
];

const CATEGORY_STYLES = [
  { icon: 'build', cls: 'bg-sky-100 text-sky-500' },
  { icon: 'cal', cls: 'bg-amber-100 text-amber-500' },
  { icon: 'chat', cls: 'bg-pink-100 text-pink-500' },
  { icon: 'home', cls: 'bg-orange-100 text-dash-brand' },
  { icon: 'home', cls: 'bg-night-100 text-night' },
];

const CATEGORY_PILLS = [
  'bg-sky-100 text-sky-600',
  'bg-sky-100 text-dash-navy',
  'bg-pink-100 text-pink-500',
  'bg-teal-100 text-teal-600',
  'bg-night-100 text-night',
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
  if (statut === 'confirmee') return 'bg-emerald-100 text-emerald-600';
  if (statut === 'annulee') return 'bg-red-100 text-red-500';
  return 'bg-orange-100 text-orange-500';
}

export default function DashboardPage() {
  const homePath = useHomePath();
  const chrome = useGerantChrome();
  const { isDark } = useGerantTheme();
  const themeClass = isDark ? ' gerant-dark' : '';
  const [mobileOpen, setMobileOpen] = useState(false);
  const gerantPath = `${homePath}/gerant`;
  const chambresPath = `${gerantPath}/chambres`;
  const demandesPath = `${gerantPath}/reservations/demandes`;

  const [rooms, setRooms] = useState<Room[]>([]);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reservationsError, setReservationsError] = useState('');
  const [payoutBalance, setPayoutBalance] = useState<PayoutBalanceData | null>(null);
  const [balanceLoading, setBalanceLoading] = useState(true);
  const [balanceError, setBalanceError] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    setReservationsError('');

    // Toujours charger les données du gérant
    Promise.allSettled([fetchMyRooms(), getReservations()])
      .then(([roomsResult, reservationsResult]) => {
        if (!alive) return;

        if (roomsResult.status === 'fulfilled') {
          setRooms(roomsResult.value);
        } else {
          setError('Impossible de charger vos chambres.');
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
      })
      .finally(() => {
        if (alive) {
          setLoading(false);
        }
      });
    
    return () => {
      alive = false;
    };
  }, []);

  // Solde affiché à titre indicatif : la page Reversements reste la source
  // pour demander un retrait (le backend revérifie toujours le montant).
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
        // Un solde indisponible ne doit pas casser le tableau de bord, mais il
        // ne doit pas non plus afficher « 0 » : on signale l'échec.
        if (alive) setBalanceError(true);
      })
      .finally(() => {
        if (alive) setBalanceLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const market = chrome.gerant?.market;
  useEffect(() => {
    if (!market) return;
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

  const roomsById = useMemo(() => new Map(rooms.map((room) => [room.id, room])), [rooms]);
  const categoryTitle = (id: string): string =>
    categories.find((category) => category.id === id)?.title ?? id;

  // Chaque section gère son propre état de chargement : la page s'affiche
  // immédiatement, même si les appels API sont lents (mobile, réseau instable).
  const categoryEntries = useMemo(() => {
    const map = new Map<string, { title: string; count: number }>();
    rooms.forEach((room) => {
      const current = map.get(room.category);
      map.set(room.category, {
        title: categoryTitle(room.category),
        count: (current?.count ?? 0) + 1,
      });
    });
    return [...map.values()].sort((a, b) => b.count - a.count);
  }, [rooms, categories]);

  const available = rooms.filter((room) => room.disponible).length;
  const occupied = rooms.length - available;
  const totalRooms = rooms.length;
  const availableShare = totalRooms > 0 ? Math.round((available / totalRooms) * 100) : 0;
  const occupiedShare = totalRooms > 0 ? Math.round((occupied / totalRooms) * 100) : 0;
  const recentRooms = rooms.slice(0, 5);
  const recentReservations = reservations.slice(0, 4);

  const todayLabel = new Date().toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const firstName = chrome.gerant?.prenom?.trim() || 'Gérant';

  return (
    <div className={`gerant-maq1 bg-[#f5f8fc] text-dash-navy antialiased${themeClass}`}>
      <svg className="absolute h-0 w-0" aria-hidden="true">
        <symbol id="home" viewBox="0 0 24 24"><path d="M3 11l9-8 9 8M5 10v10h14V10M10 20v-5h4v5" /></symbol>
        <symbol id="bed" viewBox="0 0 24 24"><path d="M3 20V5M3 16h18v4M21 16v-4a3 3 0 0 0-3-3h-7v7" /><circle cx="7" cy="11" r="1.5" /></symbol>
        <symbol id="cal" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></symbol>
        <symbol id="chat" viewBox="0 0 24 24"><path d="M21 12a8 8 0 0 1-11.6 7.1L3 21l1.9-5.4A8 8 0 1 1 21 12z" /></symbol>
        <symbol id="shield" viewBox="0 0 24 24"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4" /></symbol>
        <symbol id="user" viewBox="0 0 24 24"><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 4-6 8-6s8 2 8 6" /></symbol>
        <symbol id="crown" viewBox="0 0 24 24"><path d="M3 7l4.5 4L12 4l4.5 7L21 7l-2 12H5z" fill="currentColor" /></symbol>
        <symbol id="mega" viewBox="0 0 24 24"><path d="M3 11v3l12 5V6zM15 9a3 3 0 0 1 0 6M6 15l1 5h3l-1-4" /></symbol>
        <symbol id="down" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6" /></symbol>
        <symbol id="up" viewBox="0 0 24 24"><path d="M6 15l6-6 6 6" /></symbol>
        <symbol id="plus" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></symbol>
        <symbol id="tag" viewBox="0 0 24 24"><path d="M3 12V4h8l10 10-8 8z" /><circle cx="7.5" cy="8.5" r="1" /></symbol>
        <symbol id="bell" viewBox="0 0 24 24"><path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4zM10 21h4" /></symbol>
        <symbol id="search" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></symbol>
        <symbol id="arrow" viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6" /></symbol>
        <symbol id="bulb" viewBox="0 0 24 24"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z" /></symbol>
        <symbol id="chart" viewBox="0 0 24 24"><path d="M5 21V10M12 21V4M19 21v-8" /></symbol>
        <symbol id="bolt" viewBox="0 0 24 24"><path d="M13 2L4 14h7l-1 8 9-12h-7z" /></symbol>
        <symbol id="check" viewBox="0 0 24 24"><path d="M5 12l5 5 9-10" /></symbol>
        <symbol id="x" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" /></symbol>
        <symbol id="doc" viewBox="0 0 24 24"><path d="M6 3h8l4 4v14H6zM9 13h6M9 17h6" /></symbol>
        <symbol id="mail" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></symbol>
        <symbol id="build" viewBox="0 0 24 24"><path d="M5 21V4h10v17M15 9h4v12M9 8h2M9 12h2M9 16h2M3 21h18" /></symbol>
        <symbol id="list" viewBox="0 0 24 24"><path d="M4 6h2M4 12h2M4 18h2M9 6h11M9 12h11M9 18h11" /></symbol>
        <symbol id="dots" viewBox="0 0 24 24"><g fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></g></symbol>
        <symbol id="sun" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></symbol>
        <symbol id="moon" viewBox="0 0 24 24"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></symbol>
      </svg>

      <div className="flex min-h-screen">
        {mobileOpen && <div className="fixed inset-0 z-40 bg-black/40 lg:hidden" onClick={() => setMobileOpen(false)} />}
        <div className={`${mobileOpen ? 'fixed inset-y-0 left-0 z-50 lg:static' : 'hidden lg:block'}`}>
          <GerantSidebar className={mobileOpen ? '!flex' : ''} />
        </div>

        <main className="min-w-0 flex-1 px-4 py-4 lg:px-7">
          <header className="flex items-center gap-4">
            <button className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-slate-200 bg-white text-dash-navy lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Ouvrir le menu">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M3 6h18M3 12h18M3 18h18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>
            </button>
            <label className="hidden sm:flex card flex max-w-3xl flex-1 items-center gap-3 px-5 py-3 text-slate-400">
              <Icon id="search" className="i h-5 w-5" />
              <input type="search" placeholder="Rechercher une chambre, une catégorie…" className="w-full bg-transparent text-sm outline-none placeholder:text-slate-400" />
            </label>
            <GerantThemeToggle />

            <GerantNotifications variant="dashboard" className="ml-auto" />
            <div className="card flex items-center gap-3 py-2 pl-2 pr-4">
              <span className="avatar h-10 w-10 text-xs">{chrome.initials}</span>
              <div className="hidden text-xs sm:block"><p className="font-semibold">{chrome.displayName}</p><p className="text-slate-400">Gérant</p></div>
              <GerantLogoutButton className="ml-1" />
            </div>
          </header>

          <div className="mt-6 flex flex-wrap items-start justify-between gap-2">
            <div>
              <h1 className="dash-page-head dash-page-head--xl">Bonjour {firstName} <span className="dash-wave">👋</span></h1>
              <p className="mt-1 text-sm text-slate-500">Voici un aperçu de votre activité sur HabiCI.</p>
            </div>
            <div className="text-left text-xs text-slate-500 sm:text-right">
              <p className="flex items-center gap-2 font-semibold text-dash-navy sm:justify-end">Aujourd’hui <Icon id="cal" className="i h-4 w-4" /></p>
              <p>{todayLabel}</p>
            </div>
          </div>

          {(error || loading) && (
            <p role={error ? 'alert' : undefined} className={`mt-4 text-sm ${error ? 'text-red-600' : 'text-slate-500'}`}>
              {error || 'Chargement de votre activité...'}
            </p>
          )}

          <div className="mt-5 grid items-start gap-5 xl:grid-cols-[1fr_340px]">
            <div className="min-w-0 space-y-5">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5">
                <div className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:gap-4 sm:p-5">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-sky-100 text-sky-500 sm:h-16 sm:w-16"><Icon id="bed" className="i h-6 w-6 sm:h-8 sm:w-8" /></span>
                  <div className="min-w-0">
                    <p className="text-xs leading-tight text-slate-600 sm:text-sm">Chambres enregistrées</p>
                    <p className="text-2xl font-bold sm:text-3xl">{loading ? '…' : totalRooms}</p>
                    <p className="mt-1 text-[10px] font-medium text-sky-500 sm:text-xs">{loading ? 'Chargement…' : totalRooms > 0 ? 'Toutes vos annonces' : 'Aucune annonce'}</p>
                  </div>
                </div>
                <div className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:gap-4 sm:p-5">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-emerald-100 sm:h-16 sm:w-16"><span className="grid h-7 w-7 place-items-center rounded-full bg-emerald-500 text-white sm:h-9 sm:w-9"><Icon id="check" className="i h-4 w-4 !stroke-[2.5] sm:h-5 sm:w-5" /></span></span>
                  <div className="min-w-0">
                    <p className="text-xs leading-tight text-slate-600 sm:text-sm">Chambres disponibles</p>
                    <p className="text-2xl font-bold sm:text-3xl">{loading ? '…' : available}</p>
                    <p className="mt-1 text-[10px] font-medium text-emerald-500 sm:text-xs">{loading ? 'Chargement…' : `${availableShare}% du parc`}</p>
                  </div>
                </div>
                <div className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:gap-4 sm:p-5">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-orange-100 text-dash-brand sm:h-16 sm:w-16"><Icon id="home" className="i h-6 w-6 sm:h-8 sm:w-8" /></span>
                  <div className="min-w-0">
                    <p className="text-xs leading-tight text-slate-600 sm:text-sm">Chambres occupées</p>
                    <p className="text-2xl font-bold sm:text-3xl">{loading ? '…' : occupied}</p>
                    <p className="mt-1 text-[10px] font-medium text-dash-brand sm:text-xs">{loading ? 'Chargement…' : `${occupiedShare}% du parc`}</p>
                  </div>
                </div>
              </div>

              <Link
                to={`${gerantPath}/reversements`}
                className="card flex flex-wrap items-center gap-3 p-4 transition hover:border-orange-200 hover:shadow-md sm:gap-4 sm:p-5"
              >
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-emerald-100 text-emerald-600 sm:h-14 sm:w-14">
                  <Icon id="check" className="i h-6 w-6 !stroke-[2.5] sm:h-7 sm:w-7" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-slate-600">Solde disponible</p>
                  <p className="text-xl font-bold text-dash-navy sm:text-2xl">
                    {balanceLoading ? (
                      '…'
                    ) : balanceError ? (
                      '—'
                    ) : (
                      <>
                        {formatPrice(payoutBalance?.available ?? 0)}{' '}
                        <span className="text-sm font-semibold text-slate-500">
                          {payoutBalance?.currency ?? 'XOF'}
                        </span>
                      </>
                    )}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    {balanceLoading ? (
                      'Chargement du solde…'
                    ) : balanceError ? (
                      'Solde momentanément indisponible — voir Reversements.'
                    ) : (
                      <>
                        En cours : {formatPrice(payoutBalance?.pending ?? 0)} · Déjà versé :{' '}
                        {formatPrice(payoutBalance?.paid ?? 0)}
                      </>
                    )}
                  </p>
                </div>
                <span className="link inline-flex w-full items-center justify-center gap-1 !font-semibold sm:w-auto">
                  Retirer <Icon id="arrow" className="i h-3.5 w-3.5" />
                </span>
              </Link>

              <section className="card p-5">
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="text-lg font-bold">Catégories de vos chambres</h2>
                  <Link to={chambresPath} className="link">Voir tout <Icon id="arrow" className="i h-3.5 w-3.5" /></Link>
                </div>
                {categoryEntries.length === 0 ? (
                  <p className="py-4 text-sm text-slate-500">Aucune catégorie pour le moment. Ajoutez une chambre pour commencer.</p>
                ) : (
                  <div className="grid grid-cols-2 gap-2 sm:gap-3 md:grid-cols-3 2xl:grid-cols-5">
                    {categoryEntries.map((entry, index) => {
                      const style = CATEGORY_STYLES[index % CATEGORY_STYLES.length];
                      return (
                        <div className="flex min-w-0 items-center gap-2 rounded-xl border border-slate-100 p-2.5 sm:gap-3 sm:p-3" key={entry.title}>
                          <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full sm:h-12 sm:w-12 ${style.cls}`}><Icon id={style.icon} className="i h-5 w-5 sm:h-6 sm:w-6" /></span>
                          <div className="min-w-0 text-xs">
                            <p className="truncate font-medium" title={entry.title}>{entry.title}</p>
                            <p className="mt-1 text-slate-500">{entry.count}</p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              <div className="grid items-start gap-5 2xl:grid-cols-[1.9fr_1fr]">
                <section className="card p-5">
                  <div className="mb-3 flex items-center justify-between">
                    <h2 className="flex items-center gap-3 text-lg font-bold"><Icon id="bed" className="i h-6 w-6" />Chambres récentes</h2>
                    <Link to={chambresPath} className="link !text-dash-navy !font-medium">Voir toutes <Icon id="arrow" className="i h-3.5 w-3.5" /></Link>
                  </div>
                  <div>
                    <table className="block w-full text-left text-xs md:table">
                      <thead className="hidden text-slate-600 md:table-header-group">
                        <tr><th className="pb-3 font-medium">Photo</th><th className="pb-3 font-medium">Titre</th><th className="pb-3 font-medium">Catégorie</th><th className="pb-3 font-medium">Statut</th></tr>
                      </thead>
                      <tbody className="block space-y-2 md:table-row-group md:space-y-0">
                        {recentRooms.length === 0 && (
                          <tr className="block rounded-xl border border-slate-100 p-4 text-slate-500 md:table-row md:border-0 md:border-t md:p-0">
                            <td colSpan={4} className="block md:table-cell md:py-4">Aucune chambre enregistrée pour le moment.</td>
                          </tr>
                        )}
                        {recentRooms.map((room, index) => (
                          <tr className="grid grid-cols-[2.75rem_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-2 rounded-xl border border-slate-100 bg-slate-50/60 p-2.5 md:table-row md:gap-0 md:rounded-none md:border-0 md:border-t md:border-slate-100 md:bg-transparent md:p-0" key={room.id}>
                            <td className="col-start-1 row-span-3 md:table-cell md:py-3 md:pr-3">
                              {room.img ? (
                                <img src={room.img} alt="" className="h-11 w-11 rounded-lg object-cover md:h-12 md:w-16" />
                              ) : (
                                <div className={`h-11 w-11 rounded-lg bg-gradient-to-br md:h-12 md:w-16 ${ROOM_GRADIENTS[index % ROOM_GRADIENTS.length]}`}></div>
                              )}
                            </td>
                            <td className="col-span-2 col-start-2 min-w-0 md:table-cell md:pr-3">
                              <p className="truncate text-[13px] font-semibold leading-snug" title={room.title}>{room.title}</p>
                              <p className="mt-0.5 truncate text-slate-400">{[room.quartier, room.ville].filter(Boolean).join(', ') || '—'}</p>
                            </td>
                            <td className="col-start-2 md:table-cell"><span className={`pill ${CATEGORY_PILLS[index % CATEGORY_PILLS.length]}`}>{categoryTitle(room.category)}</span></td>
                            <td className="col-start-3 justify-self-end md:table-cell"><span className={`pill ${room.disponible ? 'bg-emerald-100 text-emerald-600' : 'bg-orange-100 text-orange-500'}`}>{room.disponible ? 'Disponible' : 'Occupée'}</span></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>

                <div className="space-y-5">
                  <section className="card p-5">
                    <div className="mb-3 flex items-center justify-between">
                      <h2 className="flex items-center gap-3 text-sm font-bold"><Icon id="cal" className="i h-5 w-5 text-slate-500" />Dernières demandes de réservation</h2>
                      <Link to={demandesPath} className="link !font-medium !text-dash-navy">Voir tout <Icon id="arrow" className="i h-3 w-3" /></Link>
                    </div>
                    <ul className="divide-y divide-slate-100 text-xs">
                      {reservationsError && (
                        <li className="py-3 text-slate-500">{reservationsError}</li>
                      )}
                      {!reservationsError && recentReservations.length === 0 && (
                        <li className="py-3 text-slate-500">Aucune demande de réservation pour le moment.</li>
                      )}
                      {recentReservations.map((reservation) => {
                        const room = roomsById.get(reservation.roomId);
                        return (
                          <li className="flex items-center gap-3 py-3" key={reservation.id}>
                            <span className="avatar h-10 w-10 text-xs">{initialsOf(reservation.clientName)}</span>
                            <div className="min-w-0 flex-1">
                              <p className="font-semibold">{reservation.clientName}</p>
                              <p className="text-slate-500">{formatDay(reservation.createdAt)} · {nightsOf(reservation)} nuit{nightsOf(reservation) > 1 ? 's' : ''} · {room ? categoryTitle(room.category) : reservation.roomTitle}</p>
                            </div>
                            <span className={`pill shrink-0 ${statutPill(reservation.statut)}`}>{statutLabels[reservation.statut]}</span>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                </div>
              </div>

              <section className="flex flex-wrap items-center gap-4 rounded-2xl border border-sky-100 bg-sky-50 p-4">
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-amber-400 text-white"><Icon id="crown" className="i h-6 w-6" /></span>
                <div className="min-w-0 flex-1">
                  <p className="font-bold">Votre activité, plus de visibilité !</p>
                  <p className="text-xs text-slate-600">Avec le Premium, vous bénéficiez d’un meilleur positionnement, plus de réservations et d’outils avancés.</p>
                </div>
                <Link to={`${gerantPath}/premium`} className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-dash-brand px-5 py-2.5 text-xs font-semibold text-white hover:bg-dash-brand-dark sm:w-auto">Découvrir le Premium <Icon id="arrow" className="i h-3.5 w-3.5" /></Link>
              </section>
            </div>

            <div className="card p-5">
              <h2 className="mb-4 flex items-center gap-3 font-bold"><Icon id="bolt" className="i h-5 w-5 text-dash-brand" />Actions rapides</h2>
              <div className="space-y-3">
                <Link to={`${chambresPath}/ajouter`} className="flex items-center gap-4 rounded-xl bg-dash-brand p-4 text-white shadow-lg shadow-orange-200 hover:bg-dash-brand-dark">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/25"><Icon id="plus" className="i h-5 w-5 !stroke-2" /></span>
                  <span><span className="block text-sm font-semibold">Ajouter une chambre</span><span className="block text-xs text-orange-100">Avec l'assistant en 4 étapes</span></span>
                </Link>
                <Link to={`${gerantPath}/reservations/calendrier`} className="flex items-center gap-4 rounded-xl border border-slate-100 bg-slate-50 p-4 hover:bg-slate-100">
                  <Icon id="cal" className="i h-7 w-7 shrink-0 text-slate-500" />
                  <span><span className="block text-sm font-semibold">Voir mes réservations</span><span className="block text-xs text-slate-500">Planning de vos séjours</span></span>
                </Link>
                <Link to={`${gerantPath}/messages/boite-reception`} className="flex items-center gap-4 rounded-xl border border-slate-100 bg-slate-50 p-4 hover:bg-slate-100">
                  <Icon id="chat" className="i h-7 w-7 shrink-0 text-slate-500" />
                  <span><span className="block text-sm font-semibold">Voir mes messages</span><span className="block text-xs text-slate-500">Lire et répondre</span></span>
                </Link>
                <Link to={`${gerantPath}/verification`} className="flex items-center gap-4 rounded-xl border border-slate-100 bg-slate-50 p-4 hover:bg-slate-100">
                  <Icon id="shield" className="i h-7 w-7 shrink-0 text-slate-500" />
                  <span><span className="block text-sm font-semibold">{chrome.gerant?.is_verified ? 'Compte vérifié' : 'Vérifier mon compte'}</span><span className="block text-xs text-slate-500">{chrome.gerant?.is_verified ? 'Statut confirmé' : 'Obtenir le statut vérifié'}</span></span>
                </Link>
              </div>
            </div>
          </div>
          
        </main>
      </div>
    </div>
  );
}
