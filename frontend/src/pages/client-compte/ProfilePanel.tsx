import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useClerk } from '@clerk/clerk-react';
import { useMarket } from '../../contexts/MarketContext';
import { marketByCode, type MarketCode } from '../../config/markets';
import type { Conversation } from '../../lib/api';
import { apiMessages } from '../../lib/api';
import { clearSessionCaches } from '../../lib/pwaCleanup';
import type { ClientNotification } from '../../lib/notifications';
import ClientNotifBell from './ClientNotifBell';

export interface ProfileFormState {
  nom: string;
  prenom: string;
  telephone: string;
}

const MARKET_CAPITALS: Record<MarketCode, string> = {
  CI: 'Abidjan', BJ: 'Cotonou', SN: 'Dakar', TG: 'Lomé', CM: 'Yaoundé',
  BF: 'Ouagadougou', CG: 'Brazzaville', GA: 'Libreville', GN: 'Conakry',
  ML: 'Bamako', NE: 'Niamey', CD: 'Kinshasa',
};

function initialsOf(first: string, last: string): string {
  return `${first.charAt(0)}${last.charAt(0)}`.toUpperCase() || 'C';
}

export default function ProfilePanel({
  profileForm,
  email,
  marketLabel,
  memberSince,
  avatarUrl,
  saving,
  error,
  success,
  unreadMessages = 0,
  stayCount = 0,
  favoriteCount = 0,
  onChange,
  onSubmit,
  clientNotifs,
  onMarkNotifRead,
}: {
  profileForm: ProfileFormState;
  email: string;
  marketLabel: string;
  memberSince: string;
  avatarUrl?: string;
  saving: boolean;
  error: string;
  success: string;
  unreadMessages?: number;
  stayCount?: number;
  favoriteCount?: number;
  onChange: (patch: Partial<ProfileFormState>) => void;
  onSubmit: (e: FormEvent) => void;
  /** Notifications serveur pollées par `ClientComptePage` (cloche + toast). */
  clientNotifs?: ClientNotification[];
  onMarkNotifRead?: (id: string) => void;
}) {
  const { market } = useMarket();
  const navigate = useNavigate();
  const { signOut } = useClerk();
  const base = `/${market.toLowerCase()}`;
  const marketCapital = MARKET_CAPITALS[market as MarketCode] ?? marketByCode(market as MarketCode).label;
  const fullName = [profileForm.prenom, profileForm.nom].filter(Boolean).join(' ') || 'Client';

  const [menuOpen, setMenuOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [twoFactor, setTwoFactor] = useState(true);
  const [priceAlerts, setPriceAlerts] = useState(true);
  const [smsConfirm, setSmsConfirm] = useState(true);
  const [showSaved, setShowSaved] = useState(false);

  useEffect(() => {
    let alive = true;
    apiMessages.inbox().then((p) => { if (alive) setConversations(p.items); }).catch(() => { if (alive) setConversations([]); });
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    if (!success) return;
    setShowSaved(true);
    const t = window.setTimeout(() => setShowSaved(false), 2500);
    return () => window.clearTimeout(t);
  }, [success]);

  const handleSubmit = (e: FormEvent) => { e.preventDefault(); onSubmit(e); };
  const handleSignOut = async () => { clearSessionCaches(); await signOut({ redirectUrl: base }); };

  const nav = [
    { label: 'Accueil', short: 'Accueil', icon: 'home', href: `${base}/compte`, active: false },
    { label: 'Mes séjours', short: 'Séjours', icon: 'luggage', href: `${base}/compte?view=stays`, active: false },
    { label: 'Messages', short: 'Messages', icon: 'chat_bubble', href: `${base}/messages`, active: false, dot: unreadMessages > 0 },
    { label: 'Mes favoris', short: 'Favoris', icon: 'favorite', href: `${base}/compte?view=favorites`, active: false },
    { label: 'Mon profil', short: 'Profil', icon: 'person', href: `${base}/compte?view=profile`, active: true },
  ];

  return (
    <div className="cdash-maq min-h-screen flex flex-col bg-light-surface text-light-on-surface font-body antialiased">
      {/* Header (shell parity) */}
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
          <nav aria-label="Navigation principale" className="hidden lg:flex items-center gap-1 bg-light-surface-container-low p-1 rounded-full">
            {nav.map((item) => (
              <Link key={item.label} to={item.href} aria-current={item.active ? 'page' : undefined} className={item.active ? 'inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-light-primary-container text-light-on-primary font-label text-label-md transition-colors duration-state-change' : 'inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-light-on-surface-variant hover:text-light-primary-container font-label text-label-md transition-colors duration-state-change'}>
                <span className="material-symbols-outlined text-title-sm" style={item.active ? { fontVariationSettings: "'FILL' 1" } : undefined} aria-hidden="true">{item.icon}</span>
                <span>{item.label}</span>
                {item.dot ? <span className="w-2 h-2 rounded-full bg-secondary-60" aria-hidden="true" /> : null}
              </Link>
            ))}
          </nav>
          <div className="flex items-center gap-2.5">
            <ClientNotifBell
              clientNotifs={clientNotifs ?? []}
              onMarkNotifRead={onMarkNotifRead ?? (() => {})}
              extraUnreadCount={conversations.reduce((s, c) => s + (c.unread_count ?? 0), 0)}
            />
            <div className="relative">
              <button type="button" aria-label={fullName} onClick={() => setProfileOpen((v) => !v)} className="flex items-center gap-2.5 pl-1 pr-3 py-1 rounded-full bg-light-surface border border-light-surface-variant hover:bg-light-surface-container-low transition-colors duration-state-change">
                <span className="w-8 h-8 rounded-full bg-light-secondary text-light-on-secondary font-headline text-title-sm flex items-center justify-center overflow-hidden">{avatarUrl ? <img src={avatarUrl} alt="" className="w-8 h-8 rounded-full object-cover" /> : initialsOf(profileForm.prenom, profileForm.nom)}</span>
                <span className="hidden sm:inline font-label text-label-md text-light-on-surface">{profileForm.prenom || fullName.split(' ')[0]}</span>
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
              <nav className="flex flex-col gap-1.5" aria-label="Navigation mobile">
                {nav.map((item) => (
                  <Link key={item.label} to={item.href} onClick={() => setMenuOpen(false)} className={item.active ? 'flex items-center gap-3 px-3.5 py-2.5 rounded-md bg-light-secondary-container text-light-on-secondary-container font-label text-label-lg' : 'flex items-center gap-3 px-3.5 py-2.5 rounded-md text-light-on-surface-variant font-label text-label-lg'}>
                    <span className={`material-symbols-outlined text-title-lg ${item.active ? 'text-light-secondary' : ''}`} style={item.active ? { fontVariationSettings: "'FILL' 1" } : undefined} aria-hidden="true">{item.icon}</span>
                    <span>{item.label}</span>
                  </Link>
                ))}
              </nav>
            </div>
            <button type="button" onClick={handleSignOut} className="w-full py-2.5 px-4 rounded-md bg-light-primary-container text-light-on-primary font-label text-label-lg">Déconnexion</button>
          </aside>
        </>
      )}

      {/* Main Content Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-gutter-lg py-gutter-lg flex flex-col gap-gutter-lg">
        {/* Midnight-Blue Profile Identity Banner */}
        <section aria-label="Identité du compte" className="rounded-xl bg-light-primary-container text-light-on-primary p-gutter-md sm:p-gutter-xl shadow-md flex flex-col md:flex-row md:items-center justify-between gap-gutter-md">
          <div className="flex items-center gap-4">
            <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-light-secondary text-light-on-secondary font-headline text-headline-md flex items-center justify-center shrink-0 overflow-hidden">
              {avatarUrl ? <img src={avatarUrl} alt="" className="w-full h-full object-cover" /> : initialsOf(profileForm.prenom, profileForm.nom)}
            </div>
            <div className="flex flex-col gap-1 min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="font-headline text-headline-sm sm:text-headline-md text-light-on-primary">{fullName}</h1>
                <span className="px-2.5 py-0.5 rounded-full bg-primary-20 text-primary-90 font-label text-label-md">Client</span>
              </div>
              <p className="text-body-sm text-primary-90 truncate">{email}</p>
              <div className="flex items-center gap-1.5 text-body-sm text-primary-90 mt-0.5">
                <span className="material-symbols-outlined text-title-sm text-secondary-60" aria-hidden="true">location_on</span>
                <span>{marketCapital}, {marketLabel} · Membre depuis {memberSince}</span>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <div className="px-4 py-2.5 rounded-lg bg-primary-20/80 text-center">
              <p className="font-headline text-title-lg text-light-on-primary tabular-nums">{stayCount}</p>
              <p className="text-body-sm text-primary-90">Séjour{stayCount > 1 ? 's' : ''}</p>
            </div>
            <div className="px-4 py-2.5 rounded-lg bg-primary-20/80 text-center">
              <p className="font-headline text-title-lg text-light-on-primary tabular-nums">{favoriteCount}</p>
              <p className="text-body-sm text-primary-90">Favoris</p>
            </div>
          </div>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
          <div className="lg:col-span-8 flex flex-col gap-gutter-lg">
            {/* Personal Information Form */}
            <section aria-labelledby="heading-info" className="rounded-lg bg-light-surface-container-lowest p-gutter-md sm:p-gutter-lg shadow-sm flex flex-col gap-gutter-md">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="material-symbols-outlined text-title-lg text-light-primary-container" aria-hidden="true">badge</span>
                  <h2 id="heading-info" className="font-headline text-title-lg text-light-on-surface">Informations personnelles</h2>
                </div>
                {(showSaved || success) && <span role="status" className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-light-success-container text-light-on-success-container font-label text-label-md"><span className="material-symbols-outlined text-title-sm" aria-hidden="true">check_circle</span><span>Enregistré</span></span>}
              </div>
              {error && <p className="rounded-md bg-light-error-container text-light-on-error-container px-3 py-2 text-body-sm" role="alert">{error}</p>}
              <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
                <label className="flex flex-col gap-1.5">
                  <span className="font-label text-label-md text-light-on-surface">Prénom</span>
                  <input type="text" value={profileForm.prenom} onChange={(e) => onChange({ prenom: e.target.value })} className="w-full rounded-md border border-light-outline-variant bg-light-surface px-3.5 py-2.5 text-body-md text-light-on-surface focus:border-light-primary-container focus:ring-2 focus:ring-primary-90 focus:outline-none" />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className="font-label text-label-md text-light-on-surface">Nom</span>
                  <input type="text" value={profileForm.nom} onChange={(e) => onChange({ nom: e.target.value })} className="w-full rounded-md border border-light-outline-variant bg-light-surface px-3.5 py-2.5 text-body-md text-light-on-surface focus:border-light-primary-container focus:ring-2 focus:ring-primary-90 focus:outline-none" />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className="font-label text-label-md text-light-on-surface">Adresse e-mail</span>
                  <input type="email" value={email} readOnly className="w-full rounded-md border border-light-outline-variant bg-light-surface px-3.5 py-2.5 text-body-md text-light-on-surface focus:border-light-primary-container focus:ring-2 focus:ring-primary-90 focus:outline-none" />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className="font-label text-label-md text-light-on-surface">Téléphone</span>
                  <input type="tel" value={profileForm.telephone} onChange={(e) => onChange({ telephone: e.target.value })} placeholder="Ajouter un numéro de téléphone" className="w-full rounded-md border border-light-outline-variant bg-light-surface px-3.5 py-2.5 text-body-md text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary-container focus:ring-2 focus:ring-primary-90 focus:outline-none" />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className="font-label text-label-md text-light-on-surface">Ville</span>
                  <input type="text" value={marketCapital} readOnly className="w-full rounded-md border border-light-outline-variant bg-light-surface px-3.5 py-2.5 text-body-md text-light-on-surface focus:border-light-primary-container focus:ring-2 focus:ring-primary-90 focus:outline-none" />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className="font-label text-label-md text-light-on-surface">Pays</span>
                  <input type="text" value={marketLabel} readOnly className="w-full rounded-md border border-light-outline-variant bg-light-surface px-3.5 py-2.5 text-body-md text-light-on-surface focus:border-light-primary-container focus:ring-2 focus:ring-primary-90 focus:outline-none" />
                </label>
                <div className="sm:col-span-2 flex justify-end pt-2">
                  <button type="submit" disabled={saving} className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-full bg-light-secondary text-light-on-secondary font-label text-label-lg hover:opacity-95 transition-colors duration-state-change disabled:opacity-60"><span>Enregistrer les modifications</span></button>
                </div>
              </form>
            </section>

            {/* Security Section */}
            <section aria-labelledby="heading-security" className="rounded-lg bg-light-surface-container-lowest p-gutter-md sm:p-gutter-lg shadow-sm flex flex-col gap-gutter-md">
              <div className="flex items-center gap-2.5">
                <span className="material-symbols-outlined text-title-lg text-light-primary-container" aria-hidden="true">lock</span>
                <h2 id="heading-security" className="font-headline text-title-lg text-light-on-surface">Sécurité et connexion</h2>
              </div>
              <div className="flex flex-col divide-y divide-light-surface-variant">
                <div className="py-3 flex items-center justify-between gap-4">
                  <div>
                    <p className="font-label text-label-lg text-light-on-surface">Mot de passe</p>
                    <p className="text-body-sm text-light-on-surface-variant">Modifiez votre mot de passe régulièrement</p>
                  </div>
                  <button type="button" className="px-4 py-2 rounded-full border border-light-outline-variant text-light-primary-container font-label text-label-md hover:bg-light-surface-container-low shrink-0">Modifier</button>
                </div>
                <div className="py-3 flex items-center justify-between gap-4">
                  <div>
                    <p className="font-label text-label-lg text-light-on-surface">Vérification en deux étapes</p>
                    <p className="text-body-sm text-light-on-surface-variant">Sécurisez vos paiements par code SMS</p>
                  </div>
                  <button type="button" role="switch" aria-checked={twoFactor} aria-label="Activer la vérification en deux étapes" onClick={() => setTwoFactor((v) => !v)} className={`w-12 h-7 rounded-full p-1 flex items-center transition-colors duration-state-change shrink-0 ${twoFactor ? 'bg-light-secondary justify-end' : 'bg-light-surface-container-high justify-start'}`}><span className="w-5 h-5 rounded-full bg-light-surface-container-lowest shadow-sm" /></button>
                </div>
              </div>
            </section>
          </div>

          <aside aria-label="Préférences et compte" className="lg:col-span-4 flex flex-col gap-gutter-md">
            <section className="rounded-lg bg-light-surface-container-lowest p-gutter-md shadow-sm flex flex-col gap-gutter-md">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-title-md text-light-secondary" aria-hidden="true">tune</span>
                <h2 className="font-headline text-title-md text-light-on-surface">Préférences</h2>
              </div>
              <div className="flex flex-col gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-md text-light-on-surface-variant">Devise d'affichage</span>
                  <select className="w-full rounded-md border border-light-surface-variant bg-light-surface px-3 py-2 text-body-sm text-light-on-surface focus:border-light-primary-container focus:ring-2 focus:ring-primary-90"><option>FCFA (XOF)</option><option>Euro (EUR)</option><option>Dollar US (USD)</option></select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-md text-light-on-surface-variant">Langue</span>
                  <select className="w-full rounded-md border border-light-surface-variant bg-light-surface px-3 py-2 text-body-sm text-light-on-surface focus:border-light-primary-container focus:ring-2 focus:ring-primary-90"><option>Français</option><option>English</option></select>
                </label>
              </div>
              <div className="flex flex-col gap-3 pt-2 border-t border-light-surface-variant">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-body-sm text-light-on-surface">Alertes de prix favoris</span>
                  <button type="button" role="switch" aria-checked={priceAlerts} aria-label="Alertes de prix favoris" onClick={() => setPriceAlerts((v) => !v)} className={`w-11 h-6 rounded-full p-0.5 flex items-center transition-colors duration-state-change shrink-0 ${priceAlerts ? 'bg-light-secondary justify-end' : 'bg-light-surface-container-high justify-start'}`}><span className="w-5 h-5 rounded-full bg-light-surface-container-lowest shadow-sm" /></button>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-body-sm text-light-on-surface">Confirmations par SMS</span>
                  <button type="button" role="switch" aria-checked={smsConfirm} aria-label="Confirmations par SMS" onClick={() => setSmsConfirm((v) => !v)} className={`w-11 h-6 rounded-full p-0.5 flex items-center transition-colors duration-state-change shrink-0 ${smsConfirm ? 'bg-light-secondary justify-end' : 'bg-light-surface-container-high justify-start'}`}><span className="w-5 h-5 rounded-full bg-light-surface-container-lowest shadow-sm" /></button>
                </div>
              </div>
            </section>

            <section className="rounded-lg bg-light-surface-container-low border border-light-surface-variant p-gutter-md flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-title-md text-light-secondary" aria-hidden="true">verified_user</span>
                <h2 className="font-headline text-title-sm text-light-on-surface">Protection Linkehoo active</h2>
              </div>
              <p className="text-body-sm text-light-on-surface-variant text-pretty">Vos réservations payées sur la plateforme sont automatiquement protégées en cas d'annulation.</p>
            </section>

            <section className="rounded-lg bg-light-surface-container-lowest p-gutter-md shadow-sm flex flex-col gap-2.5">
              <button type="button" onClick={handleSignOut} className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full border border-light-outline-variant text-light-primary-container font-label text-label-md hover:bg-light-surface-container-low transition-colors duration-state-change"><span className="material-symbols-outlined text-title-sm" aria-hidden="true">logout</span><span>Se déconnecter</span></button>
              <button type="button" className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full text-light-error font-label text-label-md hover:bg-light-error-container/40 transition-colors duration-state-change"><span>Supprimer mon compte</span></button>
            </section>
          </aside>
        </div>
      </main>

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
