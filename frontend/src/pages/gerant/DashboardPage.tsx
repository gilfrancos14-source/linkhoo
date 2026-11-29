import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight, BedDouble, CalendarDays, CheckCircle2,
  Crown, Menu, MessageSquare, Plus,
  Search, ShieldCheck, Sparkles, Wallet,
} from 'lucide-react';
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
    <div className={`gerant-maq1 gerant-studio min-h-screen bg-base-200 text-base-content${themeClass}`}>
      <div className="drawer lg:drawer-open">
        <input id="gerant-drawer" type="checkbox" className="drawer-toggle" />

        <div className="drawer-content flex min-h-screen flex-col">
          <div className="navbar sticky top-0 z-30 bg-base-100 shadow-sm">
            <div className="navbar-start gap-2">
              <label htmlFor="gerant-drawer" className="btn btn-square btn-ghost lg:hidden" aria-label="Ouvrir le menu">
                <Menu size={20} />
              </label>
              <label className="input input-bordered hidden w-full max-w-md items-center gap-2 sm:flex">
                <Search size={16} className="opacity-50" />
                <input type="search" placeholder="Rechercher une chambre, une catégorie…" className="grow bg-transparent outline-none" />
              </label>
            </div>
            <div className="navbar-end gap-2">
              <GerantNotifications variant="dashboard" />
              <GerantThemeToggle />
              <div className="dropdown dropdown-end">
                <label tabIndex={0} className="btn btn-ghost avatar gap-2">
                  <span className="w-9 rounded-full bg-primary text-xs font-bold text-primary-content grid place-items-center">{chrome.initials}</span>
                  <span className="hidden text-xs font-semibold sm:block">{chrome.displayName}</span>
                </label>
                <ul tabIndex={0} className="dropdown-content menu menu-sm z-50 mt-3 w-52 rounded-box bg-base-100 p-2 shadow">
                  <li><Link to={`${gerantPath}/profil`}>Profil</Link></li>
                  <li><GerantLogoutButton className="justify-start" /></li>
                </ul>
              </div>
            </div>
          </div>

          <main className="flex-1 p-4 lg:p-8">
            <section className="hero min-h-44 rounded-box mb-6 overflow-hidden bg-primary text-primary-content" style={{ backgroundImage: 'radial-gradient(circle at 85% 20%, rgba(249,115,22,.55), transparent 45%)' }}>
              <div className="hero-content w-full flex-col items-start justify-between gap-4 p-6 sm:flex-row sm:p-8">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[.18em] text-orange-200">Tableau de bord</p>
                  <h1 className="mt-1 text-3xl font-extrabold tracking-tight">Bonjour {firstName} <span className="dash-wave">👋</span></h1>
                  <p className="mt-2 text-sm opacity-80">Voici un aperçu de votre activité sur HabiCI.</p>
                </div>
                <div className="badge badge-ghost gap-2 text-xs"><CalendarDays size={14} /> Aujourd’hui · {todayLabel}</div>
              </div>
            </section>

            {(error || loading) && (
              <p role={error ? 'alert' : undefined} className={`mb-4 text-sm ${error ? 'text-error' : 'opacity-60'}`}>
                {error || 'Chargement de votre activité...'}
              </p>
            )}

            <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
              <div className="min-w-0 space-y-6">
                <div className="stats stats-vertical w-full shadow sm:stats-horizontal lg:grid-cols-4">
                  <div className="stat">
                    <div className="stat-figure text-secondary"><BedDouble size={30} /></div>
                    <div className="stat-title">Chambres enregistrées</div>
                    <div className="stat-value text-3xl">{loading ? '…' : totalRooms}</div>
                    <div className="stat-desc">{loading ? 'Chargement…' : totalRooms > 0 ? 'Toutes vos annonces' : 'Aucune annonce'}</div>
                  </div>
                  <div className="stat">
                    <div className="stat-figure text-primary"><CheckCircle2 size={30} /></div>
                    <div className="stat-title">Chambres disponibles</div>
                    <div className="stat-value text-3xl">{loading ? '…' : available}</div>
                    <div className="stat-desc">{loading ? 'Chargement…' : `${availableShare}% du parc`}</div>
                  </div>
                  <div className="stat">
                    <div className="stat-figure text-secondary"><Sparkles size={30} /></div>
                    <div className="stat-title">Chambres occupées</div>
                    <div className="stat-value text-3xl">{loading ? '…' : occupied}</div>
                    <div className="stat-desc">{loading ? 'Chargement…' : `${occupiedShare}% du parc`}</div>
                  </div>
                  <Link to={`${gerantPath}/reversements`} className="stat hover:bg-base-200">
                    <div className="stat-figure text-primary"><Wallet size={30} /></div>
                    <div className="stat-title">Solde disponible</div>
                    <div className="stat-value text-2xl">
                      {balanceLoading ? '…' : balanceError ? '—' : <>{formatPrice(payoutBalance?.available ?? 0)} <span className="text-xs">{payoutBalance?.currency ?? 'XOF'}</span></>}
                    </div>
                    <div className="stat-desc">
                      {balanceLoading ? 'Chargement du solde…' : balanceError ? 'Solde momentanément indisponible — voir Reversements.' : <>En cours : {formatPrice(payoutBalance?.pending ?? 0)} · Déjà versé : {formatPrice(payoutBalance?.paid ?? 0)}</>}
                    </div>
                  </Link>
                </div>

                <section className="card border border-base-300 bg-base-100 shadow-sm">
                  <div className="card-body">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-widest text-secondary">Votre parc</p>
                        <h2 className="card-title">Catégories de vos chambres</h2>
                      </div>
                      <Link to={chambresPath} className="link link-primary text-xs">Voir tout <ArrowRight size={13} /></Link>
                    </div>
                    {categoryEntries.length === 0 ? (
                      <p className="py-4 text-sm opacity-60">Aucune catégorie pour le moment. Ajoutez une chambre pour commencer.</p>
                    ) : (
                      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-5">
                        {categoryEntries.map((entry, index) => {
                          const style = CATEGORY_STYLES[index % CATEGORY_STYLES.length];
                          return (
                            <div className="flex items-center gap-3 rounded-box border border-base-300 p-3" key={entry.title}>
                              <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${style.cls}`}><Icon id={style.icon} className="i h-5 w-5" /></span>
                              <span className="min-w-0"><span className="block truncate text-xs font-semibold">{entry.title}</span><span className="block text-xs opacity-60">{entry.count}</span></span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </section>

                <div className="grid items-start gap-6 2xl:grid-cols-[1.7fr_1fr]">
                  <section className="card border border-base-300 bg-base-100 shadow-sm">
                    <div className="card-body">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <p className="text-[10px] font-bold uppercase tracking-widest text-secondary">Annonces</p>
                          <h2 className="card-title"><BedDouble size={18} /> Chambres récentes</h2>
                        </div>
                        <Link to={chambresPath} className="link link-primary text-xs">Voir toutes <ArrowRight size={13} /></Link>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="table table-zebra w-full min-w-[520px] text-xs">
                          <thead><tr><th>Photo</th><th>Titre</th><th>Catégorie</th><th>Statut</th></tr></thead>
                          <tbody>
                            {recentRooms.length === 0 && <tr><td colSpan={4} className="opacity-60">Aucune chambre enregistrée pour le moment.</td></tr>}
                            {recentRooms.map((room, index) => (
                              <tr key={room.id}>
                                <td>{room.img ? <img src={room.img} alt="" className="h-12 w-16 rounded-lg object-cover" /> : <div className={`h-12 w-16 rounded-lg bg-gradient-to-br ${ROOM_GRADIENTS[index % ROOM_GRADIENTS.length]}`} />}</td>
                                <td><span className="block text-[13px] font-semibold">{room.title}</span><span className="block text-[11px] opacity-60">{[room.quartier, room.ville].filter(Boolean).join(', ') || '—'}</span></td>
                                <td><span className={`badge ${CATEGORY_PILLS[index % CATEGORY_PILLS.length]}`}>{categoryTitle(room.category)}</span></td>
                                <td><span className={`badge ${room.disponible ? 'badge-success' : 'badge-warning'}`}>{room.disponible ? 'Disponible' : 'Occupée'}</span></td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </section>

                  <section className="card border border-base-300 bg-base-100 shadow-sm">
                    <div className="card-body">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <p className="text-[10px] font-bold uppercase tracking-widest text-secondary">Activité</p>
                          <h2 className="card-title text-sm"><CalendarDays size={17} /> Dernières demandes de réservation</h2>
                        </div>
                        <Link to={demandesPath} className="link link-primary text-xs">Voir tout <ArrowRight size={13} /></Link>
                      </div>
                      <ul className="divide-y divide-base-300 text-[11px]">
                        {reservationsError && <li className="py-3 opacity-60">{reservationsError}</li>}
                        {!reservationsError && recentReservations.length === 0 && <li className="py-3 opacity-60">Aucune demande de réservation pour le moment.</li>}
                        {recentReservations.map((reservation) => {
                          const room = roomsById.get(reservation.roomId);
                          return (
                            <li className="flex items-center gap-3 py-3" key={reservation.id}>
                              <span className="avatar placeholder"><span className="w-9 rounded-full bg-primary text-xs font-bold text-primary-content">{initialsOf(reservation.clientName)}</span></span>
                              <span className="min-w-0 flex-1">
                                <span className="block font-semibold">{reservation.clientName}</span>
                                <span className="block opacity-60">{formatDay(reservation.createdAt)} · {nightsOf(reservation)} nuit{nightsOf(reservation) > 1 ? 's' : ''} · {room ? categoryTitle(room.category) : reservation.roomTitle}</span>
                              </span>
                              <span className={`badge ${statutPill(reservation.statut)}`}>{statutLabels[reservation.statut]}</span>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  </section>
                </div>

                <section className="alert rounded-box border border-base-300 bg-base-100">
                  <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-secondary text-secondary-content"><Crown size={22} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-bold">Votre activité, plus de visibilité !</span>
                    <span className="block text-xs opacity-70">Avec le Premium, vous bénéficiez d’un meilleur positionnement, plus de réservations et d’outils avancés.</span>
                  </span>
                  <Link to={`${gerantPath}/premium`} className="btn btn-secondary">Découvrir le Premium <ArrowRight size={14} /></Link>
                </section>
              </div>

              <aside className="card sticky top-20 border border-base-300 bg-base-100 shadow-sm">
                <div className="card-body">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-secondary">Gagnez du temps</p>
                  <h2 className="card-title"><Sparkles size={18} /> Actions rapides</h2>
                  <div className="mt-2 space-y-3">
                    <Link to={`${chambresPath}/ajouter`} className="btn btn-primary w-full justify-start gap-3">
                      <Plus size={18} />
                      <span className="text-left"><span className="block text-sm font-semibold">Ajouter une chambre</span><span className="block text-[11px] opacity-80">Avec l'assistant en 4 étapes</span></span>
                    </Link>
                    <Link to={`${gerantPath}/reservations/calendrier`} className="btn btn-outline w-full justify-start gap-3">
                      <CalendarDays size={18} />
                      <span className="text-left"><span className="block text-sm font-semibold">Voir mes réservations</span><span className="block text-[11px] opacity-60">Planning de vos séjours</span></span>
                    </Link>
                    <Link to={`${gerantPath}/messages/boite-reception`} className="btn btn-outline w-full justify-start gap-3">
                      <MessageSquare size={18} />
                      <span className="text-left"><span className="block text-sm font-semibold">Voir mes messages</span><span className="block text-[11px] opacity-60">Lire et répondre</span></span>
                    </Link>
                    <Link to={`${gerantPath}/verification`} className="btn btn-outline w-full justify-start gap-3">
                      <ShieldCheck size={18} />
                      <span className="text-left"><span className="block text-sm font-semibold">{chrome.gerant?.is_verified ? 'Compte vérifié' : 'Vérifier mon compte'}</span><span className="block text-[11px] opacity-60">{chrome.gerant?.is_verified ? 'Statut confirmé' : 'Obtenir le statut vérifié'}</span></span>
                    </Link>
                  </div>
                </div>
              </aside>
            </div>
          </main>
        </div>

        <div className="drawer-side">
          <label htmlFor="gerant-drawer" aria-label="Fermer le menu" className="drawer-overlay" />
          <div className="min-h-full w-64 bg-primary text-primary-content">
            <GerantSidebar className="!bg-primary !text-primary-content" />
          </div>
        </div>
      </div>
    </div>
  );
}
