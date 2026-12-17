import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useClerk } from '@clerk/clerk-react';
import { useMarket } from '../../contexts/MarketContext';
import RoomHeartButton from '../../components/RoomHeartButton';
import { marketByCode, type MarketCode } from '../../config/markets';
import { fetchCategoriesByMarket, type Category } from '../../data/categories';
import { apiMessages, type ClientMineReservationData, type Conversation, type FavoriteRoomData, type ReviewData } from '../../lib/api';
import type { ClientNotification } from '../../lib/notifications';
import { clientNotifItems } from './clientNotifItems';
import { formatPrice, priceWithCurrency } from '../../lib/roomDisplay';
import { clearSessionCaches } from '../../lib/pwaCleanup';

const MARKET_CAPITALS: Record<MarketCode, string> = {
  CI: 'Abidjan',
  BJ: 'Cotonou',
  SN: 'Dakar',
  TG: 'Lomé',
  CM: 'Yaoundé',
  BF: 'Ouagadougou',
  CG: 'Brazzaville',
  GA: 'Libreville',
  GN: 'Conakry',
  ML: 'Bamako',
  NE: 'Niamey',
  CD: 'Kinshasa',
};

const HERO_IMG = 'https://lh3.googleusercontent.com/aida/ALJJyrBmQJIsVFuV7q4XKnOJciRXBqe2Jhrb6IjIHiqpg1NNeI6eta8VfSqgkpQn-RMwz6VrmMQ8aqHLthTkX7vbgR8k4UW1BTDbF9ExnY9jU2CCN9likO9UzS0_zIIO4opxkZPO9ouYqTX1zBiIDEk3CbN3r8II3mM2c9z5Q8KcJX_5Bv_k4UgzUSUJrANCWnVnIa4wLyO2zLkdDPCGBYdQS6TJ02f32LelsK-DqtalJ20u-jheNQ';
const STAY_IMG = 'https://lh3.googleusercontent.com/aida/ALJJyrApVp3dIx09p4eekp02lhwFOSB1gkwuB4_-WdEmi3MWPc4XHylC04FgWyP63QmwO7Y6NzMumvoVUwEJHCMgy7wP9eV7nIYY6j6vyOQEXuIJ1ZwIxzvT2Ad89LHxe09ksIKx3cVjdZWRKvffHl5_vBCpKjZidZr3b5tozVm5mu-J_HBPo6Vf4HIEmKxVtmoIR6K2V0RIIJFHqgcbn9TQ0i89g2aAYWOxs8zjtTiijWQHNmmqdbgl3Zpi';

function parseIsoDate(value: string): Date | null {
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day) return null;
  const d = new Date(year, month - 1, day);
  return Number.isNaN(d.getTime()) ? null : d;
}
function formatShortDate(value: string): string {
  const d = parseIsoDate(value);
  if (!d) return value;
  return d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
}
function nightsOf(r: ClientMineReservationData): number {
  if (r.duree_nombre) return r.duree_nombre;
  const a = parseIsoDate(r.date_debut);
  const b = parseIsoDate(r.date_fin);
  if (!a || !b) return 1;
  const n = Math.round((b.getTime() - a.getTime()) / 86400000);
  return Number.isFinite(n) && n > 0 ? n : 1;
}
function stayDates(r: ClientMineReservationData): string {
  const nights = nightsOf(r);
  const unit = r.duree_unite === 'mois' ? 'mois' : nights > 1 ? 'nuits' : 'nuit';
  return `${formatShortDate(r.date_debut)} – ${formatShortDate(r.date_fin)} (${nights} ${unit})`;
}
function locationOf(r: ClientMineReservationData, fallback: string): string {
  const sep = r.room_title.indexOf(' - ');
  return sep > 0 ? r.room_title.slice(sep + 3) : fallback;
}
function titleOf(r: ClientMineReservationData): string {
  const sep = r.room_title.indexOf(' - ');
  return sep > 0 ? r.room_title.slice(0, sep) : r.room_title;
}
function initialsOf(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((p) => p.charAt(0)).join('').toUpperCase() || 'C';
}
function isThisMonth(value: string | null | undefined): boolean {
  if (!value) return false;
  const now = new Date();
  return value.slice(0, 7) === `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}
function statusLabel(statut: string): string {
  if (statut === 'confirmee') return 'Confirmée';
  if (statut === 'en_attente') return 'En attente';
  return statut;
}

export interface ClientDashboardMaqProps {
  displayName: string;
  email: string;
  profileFirstName: string;
  profileLastName: string;
  phone: string;
  avatarUrl?: string | null;
  reservations: ClientMineReservationData[];
  favorites: FavoriteRoomData[];
  reviews: ReviewData[];
  unreadMessages: number;
  loading: boolean;
  error: string;
  homePath: string;
  /** Notifications serveur pollées par `ClientComptePage` (cloche + toast). */
  clientNotifs: ClientNotification[];
  onMarkNotifRead: (id: string) => void;
}

export default function ClientDashboardMaq({
  displayName,
  email,
  avatarUrl,
  reservations,
  favorites,
  reviews,
  unreadMessages,
  loading,
  error,
  homePath,
  clientNotifs,
  onMarkNotifRead,
}: ClientDashboardMaqProps) {
  const { market } = useMarket();
  const navigate = useNavigate();
  const { signOut } = useClerk();
  const [menuOpen, setMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [readNotifs, setReadNotifs] = useState<Set<string>>(new Set());
  const [profileOpen, setProfileOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement | null>(null);
  const profileRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!notifOpen && !profileOpen) return;
    const onDown = (e: MouseEvent) => {
      if (notifOpen && notifRef.current && !notifRef.current.contains(e.target as Node)) setNotifOpen(false);
      if (profileOpen && profileRef.current && !profileRef.current.contains(e.target as Node)) setProfileOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setNotifOpen(false); setProfileOpen(false); }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [notifOpen, profileOpen]);

  const [conversations, setConversations] = useState<Conversation[]>([]);
  useEffect(() => {
    let cancelled = false;
    apiMessages.inbox().then((page) => { if (!cancelled) setConversations(page.items); }).catch(() => { if (!cancelled) setConversations([]); });
    return () => { cancelled = true; };
  }, []);

  const [heroDestination, setHeroDestination] = useState('');
  const [heroArrivee, setHeroArrivee] = useState('');
  const [heroDepart, setHeroDepart] = useState('');
  const [heroCategory, setHeroCategory] = useState('');
  const [searchError, setSearchError] = useState('');
  const [categories, setCategories] = useState<Category[]>([]);
  useEffect(() => {
    let alive = true;
    fetchCategoriesByMarket(market).then((data) => { if (alive) setCategories(data); }).catch(() => { if (alive) setCategories([]); });
    return () => { alive = false; };
  }, [market]);

  const marketCapital = MARKET_CAPITALS[market as MarketCode] ?? marketByCode(market as MarketCode).label;
  const base = `/${market.toLowerCase()}`;

  const upcoming = useMemo(() => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    return reservations
      .filter((r) => r.statut !== 'annulee')
      .filter((r) => { const d = parseIsoDate(r.date_fin); return !d || d >= today; })
      .sort((a, b) => a.date_debut.localeCompare(b.date_debut));
  }, [reservations]);
  const nextStay = upcoming[0] ?? null;
  const reservationsThisMonth = reservations.filter((r) => isThisMonth(r.created_at)).length;
  const staysThisMonth = upcoming.filter((r) => isThisMonth(r.date_debut)).length;
  const avgRating = reviews.length > 0 ? reviews.reduce((s, r) => s + r.note_appartement, 0) / reviews.length : null;
  const roomRating = (roomId: string | null | undefined): string => {
    const list = reviews.filter((r) => r.room_id === roomId);
    if (list.length === 0) return '—';
    const avg = list.reduce((s, r) => s + r.note_appartement, 0) / list.length;
    return avg.toFixed(1).replace('.', ',');
  };

  const recentMessages = useMemo(() => [...conversations]
    .sort((a, b) => (b.last_message_at ?? b.created_at ?? '').localeCompare(a.last_message_at ?? a.created_at ?? ''))
    .slice(0, 2), [conversations]);
  const recentRooms = favorites.slice(0, 2);

  // Format court « 02 déc. » identique à la maquette (sans année).
  const formatDayMonth = (value: string | null | undefined): string => {
    if (!value) return '';
    const d = parseIsoDate(value.slice(0, 10));
    if (!d) return '';
    return d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' }).replace('.', '');
  };
  // Plage courte « 24 – 26 déc. 2026 » identique à la maquette.
  const shortStayRange = (r: ClientMineReservationData): string => {
    const a = parseIsoDate(r.date_debut);
    const b = parseIsoDate(r.date_fin);
    if (!a || !b) return stayDates(r);
    const sameMonth = a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear();
    const month = b.toLocaleDateString('fr-FR', { month: 'short' }).replace('.', '');
    return sameMonth
      ? `${a.getDate()} – ${b.getDate()} ${month} ${b.getFullYear()}`
      : `${formatShortDate(r.date_debut)} – ${formatShortDate(r.date_fin)}`;
  };

  type Notif = {
    id: string;
    icon: string;
    iconClass: string;
    title: string;
    body: string;
    date: string;
    to: string;
    unread: boolean;
  };
  // Ordre et contenu identiques à la maquette : réservation, message, protection.
  // Les notifications serveur (cloche réelle) passent en premier.
  const notifications: Notif[] = clientNotifItems(clientNotifs, base);
  if (nextStay) {
    notifications.push({
      id: `reservation-${nextStay.id}`,
      icon: 'event_available',
      iconClass: 'bg-light-secondary-container text-light-secondary',
      title: 'Réservation confirmée',
      body: `${titleOf(nextStay)} à ${shortStayRange(nextStay)} (#${nextStay.id.slice(0, 6).toUpperCase()})`,
      date: formatDayMonth(nextStay.created_at),
      to: `${base}/compte?view=stays`,
      unread: true,
    });
  }
  const lastMessage = recentMessages[0];
  if (lastMessage) {
    const body = typeof lastMessage.last_message === 'string'
      ? lastMessage.last_message
      : lastMessage.last_message?.body;
    notifications.push({
      id: `message-${lastMessage.id}`,
      icon: 'chat_bubble',
      iconClass: 'bg-primary-95 text-light-primary-container',
      title: 'Nouveau message reçu',
      body: `${lastMessage.room?.title || 'Conversation'} : « ${body || 'Ouvrir la conversation'} »`,
      date: formatDayMonth(lastMessage.last_message_at),
      to: `${base}/messages`,
      unread: true,
    });
  }
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  notifications.push({
    id: 'protection',
    icon: 'verified_user',
    iconClass: 'bg-light-surface-container-low text-light-primary-container',
    title: 'Protection annulation activée',
    body: `Votre séjour à ${marketCapital} est couvert par la garantie Linkehoo.`,
    date: yesterday.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' }).replace('.', ''),
    to: `${base}/compte?view=stays`,
    unread: false,
  });
  const unreadNotifCount = notifications.filter((n) => n.unread && !readNotifs.has(n.id)).length;

  const onSearch = (e: React.FormEvent) => {
    e.preventDefault();
    // Contrôles conservés de l'ancien tableau de bord : une recherche avec une
    // seule date, ou un départ antérieur à l'arrivée, n'a aucun sens.
    if (Boolean(heroArrivee) !== Boolean(heroDepart)) {
      setSearchError('Renseignez la date d’arrivée et la date de départ.');
      return;
    }
    if (heroArrivee && heroDepart && heroDepart <= heroArrivee) {
      setSearchError('La date de départ doit être postérieure à la date d’arrivée.');
      return;
    }
    setSearchError('');
    const p = new URLSearchParams();
    if (heroDestination.trim()) p.set('q', heroDestination.trim());
    if (heroArrivee) p.set('arrivee', heroArrivee);
    if (heroDepart) p.set('depart', heroDepart);
    if (heroCategory) p.set('categorie', heroCategory);
    navigate(`${base}/recherche${p.toString() ? `?${p.toString()}` : ''}`);
  };

  const handleSignOut = async () => {
    clearSessionCaches();
    await signOut({ redirectUrl: homePath || base });
  };

  const nav = [
    { label: 'Accueil', short: 'Accueil', icon: 'home', href: `${base}/compte`, active: true },
    { label: 'Mes séjours', short: 'Séjours', icon: 'luggage', href: `${base}/compte?view=stays`, active: false },
    { label: 'Messages', short: 'Messages', icon: 'chat_bubble', href: `${base}/messages`, active: false, dot: unreadMessages > 0 },
    { label: 'Mes favoris', short: 'Favoris', icon: 'favorite', href: `${base}/compte?view=favorites`, active: false },
    { label: 'Mon profil', short: 'Profil', icon: 'person', href: `${base}/compte?view=profile`, active: false },
  ];

  return (
    <div className="cdash-maq min-h-screen flex flex-col bg-light-surface text-light-on-surface font-body antialiased">
      {/* Sleek Top Navigation Bar */}
      <header className="sticky top-0 z-30 bg-light-surface-container-lowest/95 border-b border-light-surface-variant">
        <div className="max-w-7xl mx-auto px-4 sm:px-gutter-lg h-16 flex items-center justify-between gap-gutter-md">
          {/* Brand + Mobile Menu Trigger */}
          <div className="flex items-center gap-3">
            <button id="open-menu-btn" type="button" aria-label="Ouvrir le menu" onClick={() => setMenuOpen(true)} className="lg:hidden inline-flex items-center justify-center w-10 h-10 rounded-full border border-light-surface-variant text-light-primary-container hover:bg-light-surface-container-low">
              <span className="material-symbols-outlined text-title-lg" aria-hidden="true">menu</span>
            </button>
            <Link to={`${base}/compte`} className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-md bg-light-primary-container text-light-on-primary flex items-center justify-center relative">
                <span className="material-symbols-outlined text-title-lg" aria-hidden="true">apartment</span>
                <span className="w-2.5 h-2.5 rounded-full bg-secondary-60 absolute -top-0.5 -right-0.5 border-2 border-light-surface-container-lowest" />
              </div>
              <div className="flex flex-col">
                <span className="font-headline text-title-lg text-light-primary-container leading-none">Linkehoo</span>
                <span className="hidden sm:block text-body-sm text-light-on-surface-variant mt-0.5">Votre séjour, notre priorité</span>
              </div>
            </Link>
          </div>

          {/* Centered Pill Navigation (Desktop) */}
          <nav aria-label="Navigation principale" className="hidden lg:flex items-center gap-1 bg-light-surface-container-low p-1 rounded-full">
            {nav.map((item) => (
              <Link key={item.label} to={item.href} aria-current={item.active ? 'page' : undefined}
                className={item.active
                  ? 'inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-light-primary-container text-light-on-primary font-label text-label-md transition-colors duration-state-change'
                  : 'inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-light-on-surface-variant hover:text-light-primary-container font-label text-label-md transition-colors duration-state-change'}>
                <span className="material-symbols-outlined text-title-sm" style={item.active ? { fontVariationSettings: "'FILL' 1" } : undefined} aria-hidden="true">{item.icon}</span>
                <span>{item.label}</span>
                {item.dot ? <span className="w-2 h-2 rounded-full bg-secondary-60" aria-hidden="true" /> : null}
              </Link>
            ))}
          </nav>

          {/* Right Actions */}
          <div className="flex items-center gap-2.5">
            <div id="notif-wrapper" ref={notifRef} className="relative">
              <button id="notif-btn" data-component-id="button-icon" data-component-type="button" data-component-variant="icon" type="button" aria-label="Notifications" aria-expanded={notifOpen} aria-controls="notifications-panel"
                onClick={(e) => { e.stopPropagation(); setNotifOpen((v) => !v); }}
                className="relative inline-flex items-center justify-center w-10 h-10 rounded-full bg-light-surface border border-light-surface-variant text-light-on-surface hover:bg-light-surface-container-low transition-colors duration-state-change">
                <span className="material-symbols-outlined text-title-lg" aria-hidden="true">notifications</span>
                {unreadNotifCount > 0 && <span id="notif-bell-dot" className="absolute top-2 right-2.5 w-2 h-2 rounded-full bg-secondary-60" />}
              </button>

              {notifOpen && (
                <div id="notifications-panel" role="dialog" aria-label="Notifications reçues" className="fixed inset-x-4 top-20 sm:absolute sm:inset-x-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-96 rounded-lg bg-light-surface-container-lowest border border-light-surface-variant shadow-xl z-50 overflow-hidden">
                  <div className="flex items-center justify-between px-4 py-3 border-b border-light-surface-variant bg-light-surface">
                    <div className="flex items-center gap-2">
                      <h3 className="font-headline text-title-sm text-light-primary-container">Notifications</h3>
                      <span id="notif-count-badge" className="inline-flex items-center justify-center px-2 py-0.5 rounded-full bg-light-secondary-container text-light-on-secondary-container font-label text-label-md">{unreadNotifCount}</span>
                    </div>
                    <button id="mark-all-read-btn" type="button" onClick={() => {
                      setReadNotifs(new Set(notifications.map((n) => n.id)));
                      for (const n of clientNotifs) {
                        if (!n.read) onMarkNotifRead(n.id);
                      }
                    }} className="font-label text-label-md text-light-secondary hover:underline">Tout marquer comme lu</button>
                  </div>
                  <div className="divide-y divide-light-surface-variant max-h-80 overflow-y-auto">
                    {notifications.map((n) => {
                      const isUnread = n.unread && !readNotifs.has(n.id);
                      return (
                        <button key={n.id} type="button" data-notif-item={isUnread ? 'unread' : 'read'}
                          onClick={() => {
                            setReadNotifs((prev) => new Set(prev).add(n.id));
                            if (n.id.startsWith('client-')) {
                              onMarkNotifRead(n.id.slice('client-'.length));
                            }
                            setNotifOpen(false);
                            navigate(n.to);
                          }}
                          className={`w-full text-left flex items-start gap-3 px-4 py-3 hover:bg-light-surface-container-low transition-colors duration-state-change ${isUnread ? 'bg-light-secondary-container/25' : ''}`}>
                          <span className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${n.iconClass}`}>
                            <span className="material-symbols-outlined text-title-md" aria-hidden="true">{n.icon}</span>
                          </span>
                          <span className="flex-1 min-w-0 flex flex-col gap-0.5">
                            <span className="flex items-center justify-between gap-2">
                              <span className="font-label text-label-md text-light-on-surface truncate">{n.title}</span>
                              {isUnread && <span className="notif-unread-dot w-2 h-2 rounded-full bg-secondary-60 shrink-0" />}
                            </span>
                            <span className="text-body-sm text-light-on-surface-variant text-pretty">{n.body}</span>
                            {n.date && <span className="text-body-sm text-light-on-surface-variant tabular-nums">{n.date}</span>}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div ref={profileRef} className="relative">
              <button
                type="button"
                aria-label={displayName}
                aria-haspopup="menu"
                aria-expanded={profileOpen}
                onClick={() => setProfileOpen((v) => !v)}
                className="flex items-center gap-2.5 pl-1 pr-3 py-1 rounded-full bg-light-surface border border-light-surface-variant hover:bg-light-surface-container-low transition-colors duration-state-change"
              >
                <span className="w-8 h-8 rounded-full bg-light-secondary text-light-on-secondary font-headline text-title-sm flex items-center justify-center overflow-hidden">
                  {avatarUrl ? <img src={avatarUrl} alt="" className="w-8 h-8 rounded-full object-cover" /> : initialsOf(displayName)}
                </span>
                <span className="hidden sm:inline font-label text-label-md text-light-on-surface">{displayName.split(' ')[0] || displayName}</span>
                <span className="material-symbols-outlined text-title-sm text-light-on-surface-variant" aria-hidden="true">expand_more</span>
              </button>
              {profileOpen && (
                <div role="menu" className="absolute right-0 top-full mt-2 w-56 rounded-lg bg-light-surface-container-lowest border border-light-surface-variant shadow-xl z-50 overflow-hidden">
                  <div className="px-4 py-3 border-b border-light-surface-variant">
                    <p className="font-label text-label-md text-light-on-surface truncate">{displayName}</p>
                  </div>
                  <button
                    role="menuitem"
                    type="button"
                    onClick={() => { setProfileOpen(false); navigate(`${base}/compte?view=profile`); }}
                    className="block w-full text-left px-4 py-2.5 text-body-sm text-light-on-surface hover:bg-light-surface-container-low"
                  >
                    Mon profil
                  </button>
                  <button
                    role="menuitem"
                    type="button"
                    onClick={() => { setProfileOpen(false); void handleSignOut(); }}
                    className="block w-full text-left px-4 py-2.5 text-body-sm text-light-on-surface hover:bg-light-surface-container-low"
                  >
                    Déconnexion
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Slide-Out Mobile Drawer */}
      {menuOpen && (
        <>
          <div id="drawer-overlay" className="fixed inset-0 z-40 bg-light-primary/60 lg:hidden" onClick={() => setMenuOpen(false)} />
          <aside id="mobile-drawer" className="fixed inset-y-0 left-0 z-50 w-72 bg-light-surface-container-lowest p-gutter-md flex flex-col justify-between shadow-xl lg:hidden">
            <div className="flex flex-col gap-5">
              <div className="flex items-center justify-between">
                <span className="font-headline text-title-lg text-light-primary-container">Menu Linkehoo</span>
                <button id="close-menu-btn" type="button" aria-label="Fermer le menu" onClick={() => setMenuOpen(false)} className="w-8 h-8 rounded-full flex items-center justify-center text-light-on-surface-variant hover:bg-light-surface-container-low">
                  <span className="material-symbols-outlined text-title-md" aria-hidden="true">close</span>
                </button>
              </div>
              <nav aria-label="Navigation mobile" className="flex flex-col gap-1.5">
                {nav.map((item) => (
                  <Link key={item.label} to={item.href} onClick={() => setMenuOpen(false)} className={item.active ? 'flex items-center gap-3 px-3.5 py-2.5 rounded-md bg-light-secondary-container text-light-on-secondary-container font-label text-label-lg' : 'flex items-center gap-3 px-3.5 py-2.5 rounded-md text-light-on-surface-variant font-label text-label-lg'}>
                    <span className={`material-symbols-outlined text-title-lg ${item.active ? 'text-light-secondary' : ''}`} style={item.active ? { fontVariationSettings: "'FILL' 1" } : undefined} aria-hidden="true">{item.icon}</span>
                    <span>{item.label}</span>
                  </Link>
                ))}
              </nav>
            </div>
            <button type="button" onClick={handleSignOut} className="w-full py-2.5 px-4 rounded-md bg-light-primary-container text-light-on-primary font-label text-label-lg">
              <span>Déconnexion</span>
            </button>
          </aside>
        </>
      )}

      {/* Main Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-gutter-lg py-gutter-lg flex flex-col gap-gutter-lg">
        {error && <div role="alert" className="rounded-lg bg-light-error-container text-light-on-error-container px-4 py-3 text-body-sm">{error}</div>}

        {/* Editorial Midnight-Blue Hero with Floating Search Dock */}
        <section aria-label="Recherche de séjour" className="relative rounded-xl overflow-hidden bg-light-primary-container shadow-lg">
          <img src={HERO_IMG} alt="Suite moderne Linkehoo" className="absolute inset-0 w-full h-full object-cover opacity-50" />
          <div className="relative bg-gradient-to-r from-light-primary via-light-primary-container/90 to-light-primary-container/55 p-gutter-md sm:p-gutter-xl flex flex-col gap-gutter-xl">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-gutter-md">
              <div className="flex flex-col gap-3 max-w-2xl">
                <span role="status" className="self-start inline-flex items-center gap-2 px-3 py-1 rounded-full bg-light-secondary text-light-on-secondary font-label text-label-md">Bienvenue sur Linkehoo</span>
                <h1 className="font-headline text-display-lg-mobile sm:text-display-lg text-light-on-primary text-balance">Votre prochain séjour commence ici</h1>
                <p className="text-body-lg text-primary-90 text-pretty max-w-xl">Découvrez des chambres confortables, sécurisées et au meilleur prix partout en Afrique.</p>
              </div>
              <div className="self-start md:self-end inline-flex items-center gap-2.5 px-4 py-2.5 rounded-lg bg-light-primary/80 border border-primary-20 text-light-on-primary shrink-0">
                <span className="material-symbols-outlined text-title-lg text-secondary-60" aria-hidden="true">verified_user</span>
                <div className="flex flex-col">
                  <span className="font-label text-label-md text-light-on-primary">Réservation sécurisée</span>
                  <span className="text-body-sm text-primary-90">Paiement et remboursement protégés</span>
                </div>
              </div>
            </div>

            {/* Single-Line Floating Search Dock (Desktop) / Stacked (Mobile) */}
            <form onSubmit={onSearch} className="rounded-lg lg:rounded-full bg-light-surface-container-lowest p-2.5 lg:p-2 shadow-xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[1.6fr_1fr_1fr_1fr_auto] gap-2 items-center">
              <label className="flex items-center gap-3 px-4 py-2.5 rounded-md lg:rounded-full hover:bg-light-surface-container-low cursor-text">
                <span className="material-symbols-outlined text-title-lg text-light-secondary shrink-0" aria-hidden="true">location_on</span>
                <div className="flex flex-col min-w-0 flex-1">
                  <span className="font-label text-label-md text-light-on-surface">Destination</span>
                  <input value={heroDestination} onChange={(e) => setHeroDestination(e.target.value)} type="text" placeholder="Où souhaitez-vous séjourner ?" className="border-0 p-0 text-body-sm text-light-on-surface placeholder:text-light-on-surface-variant focus:ring-0 bg-transparent w-full" />
                </div>
              </label>
              <label className="flex items-center gap-2.5 px-4 py-2.5 rounded-md lg:rounded-none border-t sm:border-t-0 lg:border-l border-light-surface-variant hover:bg-light-surface-container-low cursor-pointer">
                <span className="material-symbols-outlined text-title-md text-light-primary-container shrink-0" aria-hidden="true">calendar_today</span>
                <div className="flex flex-col min-w-0 flex-1">
                  <span className="font-label text-label-md text-light-on-surface">Arrivée</span>
                  <input value={heroArrivee} onChange={(e) => setHeroArrivee(e.target.value)} type="date" placeholder="Choisir une date" className="border-0 p-0 text-body-sm text-light-on-surface-variant placeholder:text-light-on-surface-variant focus:ring-0 bg-transparent w-full" />
                </div>
              </label>
              <label className="flex items-center gap-2.5 px-4 py-2.5 rounded-md lg:rounded-none border-t sm:border-t-0 lg:border-l border-light-surface-variant hover:bg-light-surface-container-low cursor-pointer">
                <span className="material-symbols-outlined text-title-md text-light-primary-container shrink-0" aria-hidden="true">calendar_today</span>
                <div className="flex flex-col min-w-0 flex-1">
                  <span className="font-label text-label-md text-light-on-surface">Départ</span>
                  <input value={heroDepart} onChange={(e) => setHeroDepart(e.target.value)} type="date" placeholder="Choisir une date" className="border-0 p-0 text-body-sm text-light-on-surface-variant placeholder:text-light-on-surface-variant focus:ring-0 bg-transparent w-full" />
                </div>
              </label>
              <label className="flex items-center gap-2.5 px-4 py-2.5 rounded-md lg:rounded-none border-t sm:border-t-0 lg:border-l border-light-surface-variant hover:bg-light-surface-container-low cursor-pointer">
                <span className="material-symbols-outlined text-title-md text-light-primary-container shrink-0" aria-hidden="true">hotel</span>
                <div className="flex flex-col min-w-0 flex-1">
                  <span className="font-label text-label-md text-light-on-surface">Catégorie</span>
                  <select value={heroCategory} onChange={(e) => setHeroCategory(e.target.value)} className="border-0 p-0 pr-5 text-body-sm text-light-on-surface-variant focus:ring-0 bg-transparent w-full">
                    <option value="">Toutes</option>
                    {categories.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                  </select>
                </div>
              </label>
              <div className="sm:col-span-2 lg:col-span-1">
                <button type="submit" className="w-full inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-md lg:rounded-full bg-light-secondary text-light-on-secondary font-label text-label-lg hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary-container transition-colors duration-state-change">
                  <span className="material-symbols-outlined text-title-md" aria-hidden="true">search</span>
                  <span>Rechercher</span>
                </button>
              </div>
            </form>
            {searchError && (
              <p role="alert" className="rounded-md bg-light-error-container text-light-on-error-container px-4 py-2.5 text-body-sm self-start">
                {searchError}
              </p>
            )}
          </div>
        </section>

        {/* Compact 4-Metric Strip */}
        <section aria-label="Indicateurs clés" className="grid grid-cols-2 lg:grid-cols-4 gap-gutter-md items-stretch">
          {[
            { label: 'Réservations totales', value: String(reservations.length), note: `+${reservationsThisMonth} ce mois`, noteClass: 'text-light-secondary', icon: 'bed', iconClass: 'bg-primary-95 text-light-primary-container' },
            { label: 'Séjours à venir', value: String(upcoming.length), note: `+${staysThisMonth} ce mois`, noteClass: 'text-light-secondary', icon: 'calendar_month', iconClass: 'bg-light-secondary-container text-light-secondary' },
            { label: 'Chambres favorites', value: String(favorites.length), note: '+0 ce mois', noteClass: 'text-light-on-surface-variant', icon: 'favorite', iconClass: 'bg-primary-95 text-light-primary-container' },
            { label: 'Note moyenne', value: avgRating ? avgRating.toFixed(1).replace('.', ',') : '—', note: avgRating ? `${reviews.length} avis` : 'Aucun avis', noteClass: 'text-light-on-surface-variant', icon: 'star', iconClass: 'bg-primary-95 text-light-primary-container' },
          ].map((card) => (
            <article key={card.label} className="h-full rounded-lg bg-light-surface-container-lowest p-gutter-md shadow-sm flex items-center justify-between gap-3">
              <div className="flex flex-col gap-0.5">
                <span className="text-body-sm text-light-on-surface-variant">{card.label}</span>
                <div className="flex items-baseline gap-2">
                  <span className="font-headline text-headline-md text-light-on-surface tabular-nums">{loading ? '…' : card.value}</span>
                  <span className={`font-label text-label-md tabular-nums ${card.noteClass}`}>{card.note}</span>
                </div>
              </div>
              <div className={`w-11 h-11 rounded-lg flex items-center justify-center shrink-0 ${card.iconClass}`}>
                <span className="material-symbols-outlined text-title-lg" aria-hidden="true">{card.icon}</span>
              </div>
            </article>
          ))}
        </section>

        {/* Main Bento Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
          {/* Primary Content (8 Cols) */}
          <div className="lg:col-span-8 flex flex-col gap-gutter-lg">
            {/* Featured Upcoming Reservation (Horizontal Split Card) */}
            <section aria-labelledby="heading-upcoming" className="flex flex-col gap-gutter-md">
              <div className="flex items-center justify-between">
                <h2 id="heading-upcoming" className="font-headline text-headline-sm text-light-on-surface">Vos prochaines réservations</h2>
                <Link to={`${base}/compte?view=stays`} className="inline-flex items-center gap-1 font-label text-label-md text-light-secondary hover:underline">
                  <span>Voir toutes mes réservations</span>
                  <span className="material-symbols-outlined text-title-sm" aria-hidden="true">arrow_forward</span>
                </Link>
              </div>

              {nextStay ? (
                <article className="rounded-lg bg-light-surface-container-lowest shadow-sm overflow-hidden grid grid-cols-1 sm:grid-cols-12">
                  <div className="sm:col-span-5 relative min-h-48">
                    <img src={nextStay.room?.img || STAY_IMG} alt={`${titleOf(nextStay)} à ${locationOf(nextStay, marketCapital)}`} className="w-full h-full object-cover" />
                    <span role="status" className="absolute top-3 left-3 inline-flex items-center px-3 py-1 rounded-full bg-light-success-container text-light-on-success-container font-label text-label-md">{statusLabel(nextStay.statut)}</span>
                  </div>
                  <div className="sm:col-span-7 p-gutter-md sm:p-gutter-lg flex flex-col justify-between gap-gutter-md">
                    <div className="flex flex-col gap-2">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="font-headline text-title-lg text-light-on-surface">{titleOf(nextStay)}</h3>
                        <span className="font-mono text-mono-sm text-light-on-surface-variant bg-light-surface-container-low px-2 py-0.5 rounded-sm">#{nextStay.id.slice(0, 6).toUpperCase()}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-4 text-body-sm text-light-on-surface-variant">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="material-symbols-outlined text-title-sm text-light-secondary" aria-hidden="true">location_on</span>
                          <span>{locationOf(nextStay, marketCapital)}</span>
                        </span>
                        <span className="inline-flex items-center gap-1.5 tabular-nums">
                          <span className="material-symbols-outlined text-title-sm text-light-primary-container" aria-hidden="true">calendar_today</span>
                          <span>{stayDates(nextStay)}</span>
                        </span>
                      </div>
                    </div>
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-light-surface-variant">
                      <div>
                        <span className="text-body-sm text-light-on-surface-variant block">Tarif garanti</span>
                        <p className="font-headline text-title-lg text-light-primary-container tabular-nums">
                          {nextStay.montant != null ? (
                            <>{formatPrice(nextStay.montant)} FCFA <span className="font-body text-body-sm text-light-on-surface-variant font-normal">/ nuit</span></>
                          ) : (
                            '—'
                          )}
                        </p>
                      </div>
                      <Link to={`${base}/chambre/${nextStay.room_id}`} className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-light-primary-container text-light-on-primary font-label text-label-lg hover:bg-primary-20 transition-colors duration-state-change">
                        <span>Voir le détail</span>
                        <span className="material-symbols-outlined text-title-sm" aria-hidden="true">arrow_forward</span>
                      </Link>
                    </div>
                  </div>
                </article>
              ) : (
                <div className="rounded-lg bg-light-surface-container-lowest shadow-sm p-8 text-center text-light-on-surface-variant">
                  <span className="material-symbols-outlined text-[40px] mb-2 block">luggage</span>
                  <p className="font-semibold">Aucun séjour à venir</p>
                  <p className="text-body-sm mt-1">Lancez une recherche pour réserver votre prochaine chambre.</p>
                </div>
              )}
            </section>

            {/* Recently Viewed Rooms */}
            <section aria-labelledby="heading-rooms" className="flex flex-col gap-gutter-md">
              <div className="flex items-center justify-between">
                <h2 id="heading-rooms" className="font-headline text-headline-sm text-light-on-surface">Chambres récemment consultées</h2>
                <Link to={`${base}/chambres`} className="inline-flex items-center gap-1 font-label text-label-md text-light-secondary hover:underline">
                  <span>Voir toutes les chambres</span>
                  <span className="material-symbols-outlined text-title-sm" aria-hidden="true">arrow_forward</span>
                </Link>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md items-stretch">
                {recentRooms.map((room) => (
                  <article key={room.id} className="h-full rounded-lg bg-light-surface-container-lowest shadow-sm overflow-hidden flex flex-col justify-between group">
                    <div className="relative h-44 overflow-hidden">
                      <img src={room.images?.[0] || room.img || STAY_IMG} alt={room.alt || room.title} className="w-full h-full object-cover" />
                      <RoomHeartButton
                        roomId={room.id}
                        title={room.title}
                        variant="material"
                        className="absolute top-3 right-3 w-9 h-9 rounded-full bg-light-surface-container-lowest/90 text-light-on-surface hover:text-light-secondary transition-colors duration-state-change"
                      />
                    </div>
                    <div className="p-gutter-md flex flex-col gap-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-headline text-title-md text-light-on-surface">{room.title}</h3>
                        <span className="inline-flex items-center gap-1 text-label-md text-light-on-surface tabular-nums">
                          <span className="material-symbols-outlined text-title-sm text-secondary-60" style={{ fontVariationSettings: "'FILL' 1" }} aria-hidden="true">star</span>
                          <span>{roomRating(room.id)}</span>
                        </span>
                      </div>
                      <p className="text-body-sm text-light-on-surface-variant">{room.quartier || room.ville || room.pays || marketCapital}</p>
                      <p className="font-headline text-title-md text-light-primary-container tabular-nums pt-1">
                        {room.price ? priceWithCurrency(room.price, room.price_unit) : '—'} <span className="font-body text-body-sm text-light-on-surface-variant font-normal">/ nuit</span>
                      </p>
                    </div>
                  </article>
                ))}
                {recentRooms.length === 0 && (
                  <div className="sm:col-span-2 rounded-lg bg-light-surface-container-lowest shadow-sm p-8 text-center text-light-on-surface-variant">
                    <p>Aucune chambre consultée pour le moment.</p>
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* Secondary Bento Column (4 Cols) */}
          <aside aria-label="Espace client et assistance" className="lg:col-span-4 flex flex-col gap-gutter-md">
            {/* Unified Midnight-Blue Member & Protection Card */}
            <section className="rounded-lg bg-light-primary-container text-light-on-primary p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md shadow-md">
              <div className="flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-full bg-light-secondary text-light-on-secondary font-headline text-title-lg flex items-center justify-center shrink-0">{initialsOf(displayName)}</div>
                <div className="flex flex-col min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="font-headline text-title-md text-light-on-primary truncate">{displayName}</h2>
                    <span className="px-2 py-0.5 rounded-full bg-primary-20 text-primary-90 font-label text-label-md">Client</span>
                  </div>
                  <p className="text-body-sm text-primary-90 truncate">{marketCapital}</p>
                </div>
              </div>

              <div className="flex flex-col gap-1.5 text-body-sm text-primary-90 pt-2 border-t border-primary-20">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="material-symbols-outlined text-title-sm text-secondary-60 shrink-0" aria-hidden="true">mail</span>
                  <span className="truncate">{email}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-title-sm text-secondary-60 shrink-0" aria-hidden="true">verified_user</span>
                  <span>Protection annulation activée</span>
                </div>
              </div>

              <div className="rounded-md bg-primary-20/70 p-3 text-body-sm text-primary-90 text-pretty">
                En payant via la plateforme, votre remboursement en cas d'annulation est intégralement géré par Linkehoo.
              </div>
            </section>

            {/* Recent Messages */}
            <section aria-labelledby="heading-messages" className="rounded-lg bg-light-surface-container-lowest p-gutter-md shadow-sm flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h2 id="heading-messages" className="font-headline text-title-md text-light-on-surface">Messages récents</h2>
                <Link to={`${base}/messages`} className="inline-flex items-center gap-1 font-label text-label-md text-light-secondary hover:underline">
                  <span>Voir tout</span>
                  <span className="material-symbols-outlined text-title-sm" aria-hidden="true">arrow_forward</span>
                </Link>
              </div>
              {recentMessages.length === 0 ? (
                <div className="px-2 py-4 text-body-sm text-light-on-surface-variant">Aucun message pour le moment.</div>
              ) : recentMessages.map((c) => {
                const lastBody = typeof c.last_message === 'string' ? c.last_message : c.last_message?.body;
                return (
                  <Link key={c.id} to={`${base}/messages`} className="flex items-center justify-between gap-3 p-2.5 rounded-md bg-light-surface hover:bg-light-surface-container-low transition-colors duration-state-change">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-9 h-9 rounded-full bg-light-secondary text-light-on-secondary font-label text-label-md flex items-center justify-center shrink-0">{initialsOf(c.room?.title || 'Conversation')}</span>
                      <div className="flex flex-col min-w-0">
                        <span className="font-label text-label-md text-light-on-surface truncate">{c.room?.title || 'Conversation'}</span>
                        <span className="text-body-sm text-light-on-surface-variant truncate">{lastBody || 'Ouvrir la conversation'}</span>
                      </div>
                    </div>
                    {(c.unread_count ?? 0) > 0 && <span className="w-2 h-2 rounded-full bg-secondary-60 shrink-0" />}
                  </Link>
                );
              })}
            </section>

            {/* Support Card */}
            <section className="rounded-lg bg-light-surface-container-low p-gutter-md flex flex-col gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-light-secondary-container text-light-secondary flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-title-lg" aria-hidden="true">support_agent</span>
                </div>
                <div>
                  <h2 className="font-headline text-title-sm text-light-on-surface">Votre satisfaction est notre priorité</h2>
                  <p className="text-body-sm text-light-on-surface-variant">Assistance disponible 7j/7</p>
                </div>
              </div>
              <Link to={`${base}/contact`} className="w-full inline-flex items-center justify-center gap-2 px-gutter-md py-2.5 rounded-full bg-light-secondary text-light-on-secondary font-label text-label-lg hover:opacity-95 transition-colors duration-state-change">
                <span>Contacter le support</span>
              </Link>
            </section>
          </aside>
        </div>
      </main>

      {/* Bottom Mobile Navigation Bar */}
      <nav aria-label="Navigation inférieure" className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-light-surface-container-lowest border-t border-light-surface-variant px-2 py-2 grid grid-cols-5 items-center">
        {nav.map((item) => (
          <Link key={item.label} to={item.href} aria-current={item.active ? 'page' : undefined} className={`flex flex-col items-center gap-0.5 ${item.active ? 'text-light-secondary' : 'text-light-on-surface-variant'}`}>
            <span className="material-symbols-outlined text-title-lg" style={item.active ? { fontVariationSettings: "'FILL' 1" } : undefined} aria-hidden="true">{item.icon}</span>
            <span className="font-label text-label-md">{item.short}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}
