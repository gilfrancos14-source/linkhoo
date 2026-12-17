import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useClerk } from '@clerk/clerk-react';
import { useMarket } from '../../contexts/MarketContext';
import { marketByCode, type MarketCode } from '../../config/markets';
import { fetchCategoriesByMarket, type Category } from '../../data/categories';
import type { FavoriteRoomData, Conversation } from '../../lib/api';
import { apiMessages } from '../../lib/api';
import { priceWithCurrency } from '../../lib/roomDisplay';
import { clearSessionCaches } from '../../lib/pwaCleanup';
import { useFavorites } from '../../contexts/FavoritesContext';
import type { ClientNotification } from '../../lib/notifications';
import ClientNotifBell from './ClientNotifBell';

const MARKET_CAPITALS: Record<MarketCode, string> = {
  CI: 'Abidjan', BJ: 'Cotonou', SN: 'Dakar', TG: 'Lomé', CM: 'Yaoundé',
  BF: 'Ouagadougou', CG: 'Brazzaville', GA: 'Libreville', GN: 'Conakry',
  ML: 'Bamako', NE: 'Niamey', CD: 'Kinshasa',
};
const FAV_IMG = 'https://lh3.googleusercontent.com/aida/ALJJyrCMG5icuPacjfygBGIGDUjDZqhPmu4LIbFkavtuRkYh0eeIa1GvK7ZepXXbKhtxlPhf3drjqMDEokYwQkyP8TI7q3ZGf-hvr8AddUvmsRdvgZzIQNqSHl4cZr79r1vyZ_13fW_R1weX_wfpc9N4FfP6vzuqa612blQhUU9LU4UIzGDZVuKEl-zjizWB3t8Lqyag1U2kIxIFfQJPZiRi5vZRsLHlxYOTSSpfCGafBFCsh3Ng1QTvKNJN';

function initialsOf(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((p) => p.charAt(0)).join('').toUpperCase() || 'C';
}

export interface ClientFavoritesPageProps {
  displayName: string;
  email: string;
  profileFirstName: string;
  profileLastName: string;
  phone: string;
  avatarUrl?: string | null;
  favorites: FavoriteRoomData[];
  loading: boolean;
  error: string;
  homePath: string;
  /** Notifications serveur pollées par `ClientComptePage` (cloche + toast). */
  clientNotifs: ClientNotification[];
  onMarkNotifRead: (id: string) => void;
}

export default function ClientFavoritesPage({
  displayName, email, profileFirstName, profileLastName, avatarUrl,
  favorites, loading, error, homePath, clientNotifs, onMarkNotifRead,
}: ClientFavoritesPageProps) {
  const { market } = useMarket();
  const navigate = useNavigate();
  const { signOut } = useClerk();
  const { remove } = useFavorites();
  const base = `/${market.toLowerCase()}`;
  const fullName = [profileFirstName, profileLastName].filter(Boolean).join(' ') || displayName || 'Client';

  const [menuOpen, setMenuOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [cat, setCat] = useState<'all' | 'suite' | 'studio'>('all');
  const [categories, setCategories] = useState<Category[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);

  useEffect(() => {
    let alive = true;
    fetchCategoriesByMarket(market).then((d) => { if (alive) setCategories(d); }).catch(() => { if (alive) setCategories([]); });
    apiMessages.inbox().then((p) => { if (alive) setConversations(p.items); }).catch(() => { if (alive) setConversations([]); });
    return () => { alive = false; };
  }, [market]);

  const unreadMessages = conversations.reduce((s, c) => s + (c.unread_count ?? 0), 0);
  const handleSignOut = async () => { clearSessionCaches(); await signOut({ redirectUrl: base }); };

  const categoryOf = (room: FavoriteRoomData): 'suite' | 'studio' | 'other' => {
    const hay = `${room.category || ''} ${room.category_title || ''} ${room.title || ''}`.toLowerCase();
    if (hay.includes('studio')) return 'studio';
    if (hay.includes('suite')) return 'suite';
    return 'other';
  };
  const visible = useMemo(() => {
    if (!Array.isArray(favorites)) return [];
    if (cat === 'all') return favorites;
    return favorites.filter((f) => categoryOf(f) === cat);
  }, [favorites, cat]);
  const countAll = Array.isArray(favorites) ? favorites.length : 0;
  const countSuite = Array.isArray(favorites) ? favorites.filter((f) => categoryOf(f) === 'suite').length : 0;
  const countStudio = Array.isArray(favorites) ? favorites.filter((f) => categoryOf(f) === 'studio').length : 0;

  const nav = [
    { label: 'Accueil', short: 'Accueil', icon: 'home', href: `${base}/compte`, active: false },
    { label: 'Mes séjours', short: 'Séjours', icon: 'luggage', href: `${base}/compte?view=stays`, active: false },
    { label: 'Messages', short: 'Messages', icon: 'chat_bubble', href: `${base}/messages`, active: false, dot: unreadMessages > 0 },
    { label: 'Mes favoris', short: 'Favoris', icon: 'favorite', href: `${base}/compte?view=favorites`, active: true },
    { label: 'Mon profil', short: 'Profil', icon: 'person', href: `${base}/compte?view=profile`, active: false },
  ];
  const renderNav = (mobile = false) => nav.map((item) => (
    <Link key={item.label} to={item.href} aria-current={item.active ? 'page' : undefined} onClick={() => setMenuOpen(false)} className={mobile
      ? (item.active ? 'flex items-center gap-3 px-3.5 py-2.5 rounded-md bg-light-secondary-container text-light-on-secondary-container font-label text-label-lg' : 'flex items-center gap-3 px-3.5 py-2.5 rounded-md text-light-on-surface-variant font-label text-label-lg')
      : (item.active ? 'inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-light-primary-container text-light-on-primary font-label text-label-md transition-colors duration-state-change' : 'inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-light-on-surface-variant hover:text-light-primary-container font-label text-label-md transition-colors duration-state-change')}>
      <span className={`material-symbols-outlined ${mobile ? 'text-title-lg' : 'text-title-sm'} ${item.active ? 'text-light-secondary' : ''}`} style={item.active ? { fontVariationSettings: "'FILL' 1" } : undefined} aria-hidden="true">{item.icon}</span>
      <span>{mobile ? item.short : item.label}</span>
      {item.dot ? <span className="w-2 h-2 rounded-full bg-secondary-60" aria-hidden="true" /> : null}
    </Link>
  ));

  return (
    <div className="cdash-maq min-h-screen flex flex-col bg-light-surface text-light-on-surface font-body antialiased">
      <header className="sticky top-0 z-30 bg-light-surface-container-lowest/95 border-b border-light-surface-variant">
        <div className="max-w-7xl mx-auto px-4 sm:px-gutter-lg h-16 flex items-center justify-between gap-gutter-md">
          <div className="flex items-center gap-3">
            <button type="button" aria-label="Ouvrir le menu" onClick={() => setMenuOpen(true)} className="lg:hidden inline-flex items-center justify-center w-10 h-10 rounded-full border border-light-surface-variant text-light-primary-container hover:bg-light-surface-container-low">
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
          <nav aria-label="Navigation principale" className="hidden lg:flex items-center gap-1 bg-light-surface-container-low p-1 rounded-full">{renderNav()}</nav>
          <div className="flex items-center gap-2.5">
            <ClientNotifBell clientNotifs={clientNotifs} onMarkNotifRead={onMarkNotifRead} extraUnreadCount={unreadMessages} />
            <div className="relative">
              <button type="button" aria-label={fullName} onClick={() => setProfileOpen((v) => !v)} className="flex items-center gap-2.5 pl-1 pr-3 py-1 rounded-full bg-light-surface border border-light-surface-variant hover:bg-light-surface-container-low transition-colors duration-state-change">
                <span className="w-8 h-8 rounded-full bg-light-secondary text-light-on-secondary font-headline text-title-sm flex items-center justify-center overflow-hidden">{avatarUrl ? <img src={avatarUrl} alt="" className="w-8 h-8 rounded-full object-cover" /> : initialsOf(fullName)}</span>
                <span className="hidden sm:inline font-label text-label-md text-light-on-surface">{fullName.split(' ')[0]}</span>
                <span className="material-symbols-outlined text-title-sm text-light-on-surface-variant" aria-hidden="true">expand_more</span>
              </button>
              {profileOpen && (
                <div role="menu" className="absolute right-0 top-full mt-2 w-56 rounded-lg bg-light-surface-container-lowest border border-light-surface-variant shadow-xl z-50 overflow-hidden">
                  <div className="px-4 py-3 border-b border-light-surface-variant"><p className="font-label text-label-md text-light-on-surface truncate">{fullName}</p></div>
                  <button role="menuitem" type="button" onClick={() => { setProfileOpen(false); navigate(`${base}/compte?view=profile`); }} className="block w-full text-left px-4 py-2.5 text-body-sm text-light-on-surface hover:bg-light-surface-container-low">Mon profil</button>
                  <button role="menuitem" type="button" onClick={handleSignOut} className="block w-full text-left px-4 py-2.5 text-body-sm text-light-on-surface hover:bg-light-surface-container-low">Déconnexion</button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {menuOpen && (
        <>
          <div className="fixed inset-0 z-40 bg-light-primary/60 lg:hidden" onClick={() => setMenuOpen(false)} />
          <aside className="fixed inset-y-0 left-0 z-50 w-72 bg-light-surface-container-lowest p-gutter-md flex flex-col justify-between shadow-xl lg:hidden">
            <div className="flex flex-col gap-5">
              <div className="flex items-center justify-between">
                <span className="font-headline text-title-lg text-light-primary-container">Menu Linkehoo</span>
                <button type="button" aria-label="Fermer le menu" onClick={() => setMenuOpen(false)} className="w-8 h-8 rounded-full flex items-center justify-center text-light-on-surface-variant hover:bg-light-surface-container-low"><span className="material-symbols-outlined text-title-md" aria-hidden="true">close</span></button>
              </div>
              <nav className="flex flex-col gap-1.5" aria-label="Navigation mobile">{renderNav(true)}</nav>
            </div>
            <button type="button" onClick={handleSignOut} className="w-full py-2.5 px-4 rounded-md bg-light-primary-container text-light-on-primary font-label text-label-lg">Déconnexion</button>
          </aside>
        </>
      )}

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-gutter-lg py-gutter-lg flex flex-col gap-gutter-lg">
        <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-lg bg-light-primary-container text-light-on-primary flex items-center justify-center shrink-0"><span className="material-symbols-outlined text-title-lg text-secondary-60" style={{ fontVariationSettings: "'FILL' 1" }} aria-hidden="true">favorite</span></div>
              <h1 className="font-headline text-display-lg-mobile sm:text-headline-lg text-light-on-surface">Mes favoris</h1>
            </div>
            <p className="text-body-md text-light-on-surface-variant text-pretty">Retrouvez vos chambres enregistrées et comparez-les pour votre prochain séjour.</p>
          </div>
          <Link to={`${base}/recherche`} className="self-start sm:self-auto inline-flex items-center gap-2 px-4 py-2 rounded-full bg-light-surface-container-lowest border border-light-surface-variant text-light-primary-container font-label text-label-md hover:bg-light-surface-container-low transition-colors duration-state-change">
            <span className="material-symbols-outlined text-title-sm text-light-secondary" aria-hidden="true">explore</span>
            <span>Explorer les chambres</span>
          </Link>
        </section>

        <section aria-label="Filtrer les favoris" className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 overflow-x-auto">
            {([['all', 'Toutes', countAll], ['suite', 'Suites', countSuite], ['studio', 'Studios', countStudio]] as const).map(([id, label, count]) => (
              <button key={id} type="button" aria-pressed={cat === id} onClick={() => setCat(id)} className={`px-4 py-2 rounded-full font-label text-label-md shrink-0 ${cat === id ? 'bg-light-primary-container text-light-on-primary' : 'bg-light-surface-container-lowest border border-light-surface-variant text-light-on-surface-variant hover:text-light-primary-container'}`}>{label} ({count})</button>
            ))}
          </div>
        </section>

        {error && <p className="rounded-lg bg-light-error-container text-light-on-error-container px-4 py-3 text-body-sm" role="alert">{error}</p>}

        <section aria-label="Liste des chambres favorites" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-gutter-lg items-stretch">
          {loading ? (
            <p className="col-span-full py-10 text-center text-body-sm text-light-on-surface-variant">Chargement de vos favoris…</p>
          ) : visible.length === 0 ? (
            <div className="col-span-full rounded-lg bg-light-surface-container-lowest shadow-sm p-10 text-center">
              <span className="material-symbols-outlined text-[40px] text-secondary-60" style={{ fontVariationSettings: "'FILL' 1" }} aria-hidden="true">favorite</span>
              <p className="font-headline text-title-md text-light-on-surface mt-2">Aucun favori pour le moment</p>
              <p className="text-body-sm text-light-on-surface-variant mt-1">Ajoutez des chambres à vos favoris pour les retrouver ici.</p>
              <Link to={`${base}/recherche`} className="mt-4 inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-light-secondary text-light-on-secondary font-label text-label-md">Explorer les chambres</Link>
            </div>
          ) : visible.map((room, index) => {
            const isPopular = room.is_popular || room.is_guest_favourite;
            return (
              <article key={`fav-${room.id || index}`} className="h-full rounded-lg bg-light-surface-container-lowest shadow-sm overflow-hidden flex flex-col justify-between">
                <div>
                  <div className="relative h-48 overflow-hidden">
                    <img src={room.img || room.images?.[0] || FAV_IMG} alt={room.alt || room.title || 'Chambre'} className="w-full h-full object-cover" />
                    <span role="status" className={`absolute top-3 left-3 px-3 py-1 rounded-full font-label text-label-md ${isPopular ? 'bg-light-secondary text-light-on-secondary' : 'bg-light-success-container text-light-on-success-container'}`}>{isPopular ? 'Coup de cœur' : 'Disponible'}</span>
                    <button type="button" aria-label={`Retirer ${room.title || 'cette chambre'} des favoris`} onClick={() => { if (room.id) void remove(room.id).catch(() => {}); }} className="absolute top-3 right-3 w-9 h-9 rounded-full bg-light-surface-container-lowest/95 text-light-secondary flex items-center justify-center shadow-sm transition-colors duration-state-change hover:text-light-on-surface">
                      <span className="material-symbols-outlined text-title-md" style={{ fontVariationSettings: "'FILL' 1" }} aria-hidden="true">favorite</span>
                    </button>
                  </div>
                  <div className="p-gutter-md flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="font-headline text-title-md text-light-on-surface truncate">{room.title || 'Chambre'}</h2>
                      <span className="material-symbols-outlined text-title-lg text-secondary-60" style={{ fontVariationSettings: "'FILL' 1" }} aria-hidden="true">favorite</span>
                    </div>
                    <div className="flex items-center gap-1.5 text-body-sm text-light-on-surface-variant">
                      <span className="material-symbols-outlined text-title-sm text-light-secondary" aria-hidden="true">location_on</span>
                      <span>{room.quartier || room.ville || MARKET_CAPITALS[market as MarketCode] || market}</span>
                    </div>
                    {room.description && <p className="text-body-sm text-light-on-surface-variant text-pretty line-clamp-2">{room.description}</p>}
                  </div>
                </div>
                <footer className="px-gutter-md pb-gutter-md pt-3 border-t border-light-surface-variant flex items-center justify-between gap-2">
                  <p className="font-headline text-title-md text-light-primary-container tabular-nums">{room.price ? priceWithCurrency(room.price, room.price_unit || 'FCFA') : '—'} <span className="font-body text-body-sm text-light-on-surface-variant font-normal">/ nuit</span></p>
                  <button type="button" onClick={() => navigate(`${base}/chambre/${room.id}`)} className="px-4 py-2 rounded-full bg-light-secondary text-light-on-secondary font-label text-label-md hover:opacity-95 transition-colors duration-state-change">Réserver</button>
                </footer>
              </article>
            );
          })}
        </section>
      </main>

      <nav aria-label="Navigation inférieure" className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-light-surface-container-lowest border-t border-light-surface-variant px-2 py-2 grid grid-cols-5 items-center">{renderNav()}</nav>
    </div>
  );
}
