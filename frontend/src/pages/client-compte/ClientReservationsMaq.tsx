import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useClerk } from '@clerk/clerk-react';
import { useMarket } from '../../contexts/MarketContext';
import RoomHeartButton from '../../components/RoomHeartButton';
import { marketByCode, type MarketCode } from '../../config/markets';
import type { ClientMineReservationData, Conversation, ReviewData } from '../../lib/api';
import { apiClients, apiMessages } from '../../lib/api';
import { canPayReservation, paymentLabels } from '../../lib/reservations';
import { formatPrice } from '../../lib/roomDisplay';
import { clearSessionCaches } from '../../lib/pwaCleanup';
import { getClientMissions, type ClientMissionRow } from '../../services/taxi';
import type { ClientNotification } from '../../lib/notifications';
import { clientNotifItems } from './clientNotifItems';
import ReviewForm from './ReviewForm';
import TaxiReservationModal from './TaxiReservationModal';
import type { ReviewFormState } from './types';
import ClientReservationsCalendar from './ClientReservationsCalendar';

const MARKET_CAPITALS: Record<MarketCode, string> = {
  CI: 'Abidjan', BJ: 'Cotonou', SN: 'Dakar', TG: 'Lomé', CM: 'Yaoundé',
  BF: 'Ouagadougou', CG: 'Brazzaville', GA: 'Libreville', GN: 'Conakry',
  ML: 'Bamako', NE: 'Niamey', CD: 'Kinshasa',
};
const STAY_IMG = 'https://lh3.googleusercontent.com/aida/ALJJyrApVp3dIx09p4eekp02lhwFOSB1gkwuB4_-WdEmi3MWPc4XHylC04FgWyP63QmwO7Y6NzMumvoVUwEJHCMgy7wP9eV7nIYY6j6vyOQEXuIJ1ZwIxzvT2Ad89LHxe09ksIKx3cVjdZWRKvffHl5_vBCpKjZidZr3b5tozVm5mu-J_HBPo6Vf4HIEmKxVtmoIR6K2V0RIIJFHqgcbn9TQ0i89g2aAYWOxs8zjtTiijWQHNmmqdbgl3Zpi';

type StatutVisuel = 'confirmee' | 'en_cours' | 'terminee' | 'en_attente' | 'annulee';
type TabId = 'toutes' | 'avenir' | 'encours' | 'terminees' | 'annulees';

const STATUT_STYLES: Record<StatutVisuel, { label: string; cls: string }> = {
  confirmee: { label: 'Confirmée', cls: 'ok' },
  en_cours: { label: 'En cours', cls: 'run' },
  terminee: { label: 'Terminée', cls: 'done' },
  en_attente: { label: 'En attente', cls: 'wait' },
  annulee: { label: 'Annulée', cls: 'off' },
};
const STATUT_BADGE: Record<StatutVisuel, string> = {
  confirmee: 'bg-light-success-container text-light-on-success-container',
  en_cours: 'bg-light-secondary-container text-light-on-secondary-container',
  terminee: 'bg-light-surface-container text-light-on-surface-variant',
  en_attente: 'bg-primary-95 text-light-primary-container',
  annulee: 'bg-light-error-container text-light-on-error-container',
};

function parseIsoDate(value: string): Date | null {
  const [y, m, d] = value.split('-').map(Number);
  if (!y || !m || !d) return null;
  const dt = new Date(y, m - 1, d);
  return Number.isNaN(dt.getTime()) ? null : dt;
}
function formatShortDate(value: string): string {
  const dt = parseIsoDate(value);
  if (!dt) return value;
  return dt.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
}
function nightsOf(r: ClientMineReservationData): number {
  if (r.duree_nombre) return r.duree_nombre;
  const a = parseIsoDate(r.date_debut);
  const b = parseIsoDate(r.date_fin);
  if (!a || !b) return 1;
  const n = Math.round((b.getTime() - a.getTime()) / 86_400_000);
  return Number.isFinite(n) && n > 0 ? n : 1;
}
function cityOf(r: ClientMineReservationData): string {
  const sep = r.room_title.indexOf(' - ');
  return sep > 0 ? r.room_title.slice(sep + 3) : '';
}
function titleOf(r: ClientMineReservationData): string {
  const sep = r.room_title.indexOf(' - ');
  return sep > 0 ? r.room_title.slice(0, sep) : r.room_title;
}
function initialsOf(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((p) => p.charAt(0)).join('').toUpperCase() || 'C';
}
function visualStatut(r: ClientMineReservationData, todayIso: string): StatutVisuel {
  if (r.statut === 'annulee') return 'annulee';
  if (r.statut === 'en_attente') return 'en_attente';
  if (r.date_fin < todayIso) return 'terminee';
  if (r.date_debut <= todayIso) return 'en_cours';
  return 'confirmee';
}
function tabOf(r: ClientMineReservationData, todayIso: string): TabId {
  if (r.statut === 'annulee') return 'annulees';
  if (r.date_debut > todayIso) return 'avenir';
  if (r.date_fin >= todayIso) return 'encours';
  return 'terminees';
}

export interface ClientReservationsMaqProps {
  displayName: string;
  profileFirstName: string;
  profileLastName: string;
  avatarUrl?: string | null;
  unreadMessages: number;
  reservations: ClientMineReservationData[];
  reviews: ReviewData[];
  loading: boolean;
  error: string;
  homePath: string;
  reviewsError: boolean;
  reviewable: ClientMineReservationData[];
  reviewedIds: Set<string | undefined>;
  reviewSuccess: string;
  /** Vrai après un envoi réussi : la modale affiche la vue « Merci pour votre avis ». */
  reviewSubmitted: boolean;
  cancelNotice: string;
  reviewForm: ReviewFormState | null;
  reviewError: string;
  reviewSubmitting: boolean;
  cancellingId: string | null;
  payingId?: string | null;
  onCancel: (id: string) => void;
  onOpenReviewForm: (reservation: ClientMineReservationData) => void;
  onChangeReview: (patch: Partial<ReviewFormState>) => void;
  onCloseReview: () => void;
  onSubmitReview: (e: FormEvent) => void;
  onPay?: (reservation: ClientMineReservationData) => void;
  /** Notifications serveur pollées par `ClientComptePage` (cloche + toast). */
  clientNotifs: ClientNotification[];
  onMarkNotifRead: (id: string) => void;
}

export default function ClientReservationsMaq({
  displayName, profileFirstName, profileLastName, avatarUrl, unreadMessages,
  reservations, loading, error, homePath, reviewsError, reviewable, reviewedIds,
  reviewSuccess, cancelNotice, reviewForm, reviewError, reviewSubmitting, reviewSubmitted,
  cancellingId, payingId, onCancel, onOpenReviewForm, onChangeReview,
  onCloseReview, onSubmitReview, onPay, clientNotifs, onMarkNotifRead,
}: ClientReservationsMaqProps) {
  const { market } = useMarket();
  const navigate = useNavigate();
  const { signOut } = useClerk();
  const [menuOpen, setMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement | null>(null);
  const profileRef = useRef<HTMLDivElement | null>(null);
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<TabId>('toutes');
  const [periode, setPeriode] = useState('toutes');
  const [ville, setVille] = useState('');
  const [statutFilter, setStatutFilter] = useState('');
  const [viewMode, setViewMode] = useState<'list' | 'calendar'>('list');
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [taxiByReservation, setTaxiByReservation] = useState<Record<string, ClientMissionRow>>({});
  const [taxiModalRes, setTaxiModalRes] = useState<ClientMineReservationData | null>(null);

  // Courses taxi liées aux séjours (bandeau "Taxi réservé" + bouton "Détails")
  const refreshTaxiMissions = async () => {
    try {
      const me = await apiClients.getMe();
      const rows = await getClientMissions(me.id);
      const map: Record<string, ClientMissionRow> = {};
      const isActive = (s: string) => s === 'pending' || s === 'accepted' || s === 'in_progress';
      for (const row of rows) {
        if (!row.reservation_id) continue;
        const existing = map[row.reservation_id];
        if (!existing || (isActive(row.status) && !isActive(existing.status))) {
          map[row.reservation_id] = row;
        }
      }
      setTaxiByReservation(map);
    } catch {
      // Pas de course ou profil indisponible : on n'affiche pas le bandeau.
    }
  };
  useEffect(() => { void refreshTaxiMissions(); }, []);

  useEffect(() => {
    let cancelled = false;
    apiMessages.inbox().then((p) => { if (!cancelled) setConversations(p.items); }).catch(() => { if (!cancelled) setConversations([]); });
    return () => { cancelled = true; };
  }, []);
  useEffect(() => {
    if (!notifOpen && !profileOpen) return;
    const onDown = (e: MouseEvent) => {
      if (notifOpen && notifRef.current && !notifRef.current.contains(e.target as Node)) setNotifOpen(false);
      if (profileOpen && profileRef.current && !profileRef.current.contains(e.target as Node)) setProfileOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setNotifOpen(false); setProfileOpen(false); } };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [notifOpen, profileOpen]);

  const base = `/${market.toLowerCase()}`;
  // Cloche : notifications serveur (course acceptée, paiement…) + messages.
  const serverNotifs = useMemo(() => clientNotifItems(clientNotifs, base), [clientNotifs, base]);
  const unreadServerCount = clientNotifs.filter((n) => !n.read).length;
  const marketCapital = MARKET_CAPITALS[market as MarketCode] ?? marketByCode(market as MarketCode).label;
  const marketLabel = marketByCode(market as MarketCode).label;
  const cityLabel = `${marketCapital}, ${marketLabel}`;
  const fullName = [profileFirstName, profileLastName].filter(Boolean).join(' ') || displayName || 'Client';
  const todayIso = new Date().toISOString().slice(0, 10);

  const handleSignOut = async () => { clearSessionCaches(); await signOut({ redirectUrl: base }); };
  const handleSearch = (e: FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    navigate(`${base}/recherche${q ? `?q=${encodeURIComponent(q)}` : ''}`);
  };

  const towns = useMemo(() => {
    const seen = new Set<string>();
    for (const r of reservations) seen.add(cityOf(r) || cityLabel);
    return [...seen].sort((a, b) => a.localeCompare(b));
  }, [reservations, cityLabel]);
  const counts = useMemo(() => {
    const result = { toutes: reservations.length, avenir: 0, encours: 0, terminees: 0, annulees: 0 };
    for (const r of reservations) result[tabOf(r, todayIso)] += 1;
    return result;
  }, [reservations, todayIso]);
  const filtered = useMemo(() => {
    const monthAgo = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
    return reservations.filter((r) => {
      if (tab !== 'toutes' && tabOf(r, todayIso) !== tab) return false;
      if (ville && (cityOf(r) || cityLabel) !== ville) return false;
      if (statutFilter && visualStatut(r, todayIso) !== statutFilter) return false;
      if (periode === 'avenir' && (r.statut === 'annulee' || r.date_fin < todayIso)) return false;
      if (periode === '30j' && (r.created_at ?? '').slice(0, 10) < monthAgo) return false;
      return true;
    });
  }, [reservations, tab, ville, statutFilter, periode, todayIso, cityLabel]);
  const upcoming = useMemo(
    () => reservations.filter((r) => r.statut !== 'annulee' && r.date_fin >= todayIso).sort((a, b) => a.date_debut.localeCompare(b.date_debut)),
    [reservations, todayIso],
  );
  const nextStay = upcoming[0] ?? null;
  const recentMessages = useMemo(() => [...conversations]
    .sort((a, b) => (b.last_message_at ?? b.created_at ?? '').localeCompare(a.last_message_at ?? a.created_at ?? ''))
    .slice(0, 2), [conversations]);

  const resetFilters = () => { setTab('toutes'); setPeriode('toutes'); setVille(''); setStatutFilter(''); };
  const tabs: { id: TabId; label: string }[] = [
    { id: 'toutes', label: 'Toutes' },
    { id: 'avenir', label: 'À venir' },
    { id: 'encours', label: 'En cours' },
    { id: 'terminees', label: 'Terminées' },
    { id: 'annulees', label: 'Annulées' },
  ];
  const nav = [
    { label: 'Accueil', short: 'Accueil', icon: 'home', href: `${base}/compte`, active: false },
    { label: 'Mes séjours', short: 'Séjours', icon: 'luggage', href: `${base}/compte?view=stays`, active: true },
    { label: 'Messages', short: 'Messages', icon: 'chat_bubble', href: `${base}/messages`, active: false, dot: unreadMessages > 0 },
    { label: 'Mes favoris', short: 'Favoris', icon: 'favorite', href: `${base}/compte?view=favorites`, active: false },
    { label: 'Mon profil', short: 'Profil', icon: 'person', href: `${base}/compte?view=profile`, active: false },
  ];

  const stayDatesLabel = (r: ClientMineReservationData) => `${formatShortDate(r.date_debut)} – ${formatShortDate(r.date_fin)} (${nightsOf(r)} nuits)`;

  const renderCard = (r: ClientMineReservationData) => {
    const statut = visualStatut(r, todayIso);
    const style = STATUT_STYLES[statut];
    const nights = nightsOf(r);
    const unit = r.duree_unite === 'mois' ? 'mois' : nights > 1 ? 'nuits' : 'nuit';
    const total = r.montant ? r.montant * nights : null;
    const paymentLabel = r.payment_status ? paymentLabels[r.payment_status] : null;
    const canReview = !reviewsError && reviewable.some((x) => x.id === r.id);
    // Modale encore ouverte sur cet après envoi réussi, ou avis déjà publié.
    const reviewJustSent = reviewSubmitted && reviewForm?.reservationId === r.id;
    const reviewAlready = reviewedIds.has(r.id);
    const showReviewBtn = canReview || reviewJustSent || reviewAlready;
    const reviewLabel = reviewJustSent || reviewAlready ? 'Avis envoyé' : 'Laisser un avis';
    const onReviewClick = () => {
      if (canReview || reviewJustSent) onOpenReviewForm(r);
      else navigate(`${base}/avis/${r.id}`);
    };
    const canPay = !!onPay && canPayReservation(r.payment_status, r.statut);
    const showSuivi = statut === 'en_cours';
    const showPay = !showSuivi && canPay;
    const deadline = r.cancellation_deadline ? new Date(r.cancellation_deadline) : null;
    const cancellable = !deadline || Number.isNaN(deadline.getTime()) ? true : deadline.getTime() >= Date.now();
    const showCancel = !showPay && r.statut !== 'annulee';
    const detailPath = r.room_id ? `${base}/chambre/${r.room_id}` : `${base}/recherche`;
    const destination = [r.room_title, cityOf(r) || cityLabel].filter(Boolean).join(', ');
    const taxiMission = taxiByReservation[r.id] ?? null;
    const taxiVehicleLabel = taxiMission
      ? ([taxiMission.brand, taxiMission.model].filter(Boolean).join(' ') || 'Course de taxi')
      : '';
    const taxiWhenLabel = (() => {
      if (!taxiMission) return '';
      const pt = taxiMission.pickup_time ? new Date(taxiMission.pickup_time) : null;
      if (pt && !Number.isNaN(pt.getTime())) {
        return `${pt.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' })} à ${pt.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`;
      }
      return formatShortDate(taxiMission.created_at.slice(0, 10));
    })();
    return (
      <article key={r.id} className="rounded-lg bg-light-surface-container-lowest shadow-sm overflow-hidden flex flex-col">
        <div className="p-gutter-md sm:p-gutter-lg grid grid-cols-1 md:grid-cols-12 gap-gutter-md items-start">
          <div className="md:col-span-4 relative h-44 md:h-full min-h-40 rounded-md overflow-hidden">
            {r.room?.img && <img src={r.room.img} alt={r.room.alt || r.room_title} className="w-full h-full object-cover" />}
            <RoomHeartButton
              roomId={r.room_id}
              title={r.room_title || 'cette chambre'}
              variant="material"
              className="absolute top-2.5 right-2.5 w-8 h-8 rounded-full bg-light-surface-container-lowest/90 text-light-on-surface hover:text-light-secondary"
            />
          </div>
          <div className="md:col-span-8 flex flex-col justify-between gap-gutter-md">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h2 className="font-headline text-title-lg text-light-on-surface">{titleOf(r)}</h2>
                  <span role="status" className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-label text-label-md ${STATUT_BADGE[statut]}`}>{style.label}</span>
                </div>
                <div className="flex items-center gap-1.5 text-body-sm text-light-on-surface-variant">
                  <span className="material-symbols-outlined text-title-sm text-light-secondary" aria-hidden="true">location_on</span>
                  <span>{cityOf(r) || cityLabel}</span>
                </div>
                <div className="flex items-center gap-1.5 text-body-sm text-light-on-surface tabular-nums">
                  <span className="material-symbols-outlined text-title-sm text-light-primary-container" aria-hidden="true">calendar_today</span>
                  <span>{stayDatesLabel(r)}</span>
                </div>
              </div>
              <div className="sm:text-right shrink-0">
                <p className="font-headline text-title-lg text-light-primary-container tabular-nums">
                  {r.montant != null ? (
                    <>{formatPrice(r.montant)} FCFA <span className="font-body text-body-sm text-light-on-surface-variant font-normal">/ nuit</span></>
                  ) : (
                    'Prix communiqué par le gérant'
                  )}
                </p>
                {total !== null && <p className="font-label text-label-md text-light-on-surface-variant tabular-nums">Total : {formatPrice(total)} FCFA</p>}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 py-2.5 px-3 rounded-md bg-light-surface-container-low text-body-sm text-light-on-surface-variant">
              {r.created_at && <span className="inline-flex items-center gap-1.5 tabular-nums"><span className="material-symbols-outlined text-title-sm text-light-primary-container" aria-hidden="true">schedule</span>Demande du {formatShortDate(r.created_at)}</span>}
              {paymentLabel && <span className="inline-flex items-center gap-1.5 text-light-secondary font-medium"><span className="material-symbols-outlined text-title-sm" aria-hidden="true">payments</span>{paymentLabel}</span>}
            </div>
            {taxiMission && (
              <div className="flex flex-wrap items-center justify-between gap-2 py-2.5 px-3 rounded-md bg-light-success-container/60 border border-light-success-container text-body-sm">
                <div className="flex items-center gap-2 text-light-on-success-container">
                  <span className="material-symbols-outlined text-title-sm shrink-0" aria-hidden="true">local_taxi</span>
                  <span className="font-label text-label-md">Taxi réservé · {taxiVehicleLabel}{taxiWhenLabel ? ` · ${taxiWhenLabel}` : ''}</span>
                </div>
                <button type="button" className="font-label text-label-md text-light-primary-container underline hover:opacity-80" onClick={() => setTaxiModalRes(r)}>
                  Voir les détails
                </button>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <Link to={detailPath} className="inline-flex items-center justify-center px-3.5 py-2 rounded-full border border-light-outline-variant bg-light-surface-container-lowest text-light-primary-container font-label text-label-md hover:bg-light-surface-container-low transition-colors duration-state-change">Voir le détail</Link>
                {r.statut !== 'annulee' && (
                  <button
                    type="button"
                    onClick={() => setTaxiModalRes(r)}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-full border border-light-outline-variant bg-light-surface-container-lowest text-light-primary-container font-label text-label-md hover:bg-light-surface-container-low transition-colors duration-state-change"
                  >
                    <span className="material-symbols-outlined text-title-sm text-light-secondary" aria-hidden="true">local_taxi</span>
                    {taxiMission ? 'Détails du taxi' : 'Réserver un taxi'}
                  </button>
                )}
                {showReviewBtn && (
                  <button
                    type="button"
                    onClick={onReviewClick}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-full text-light-on-surface-variant hover:bg-light-surface-container-low font-label text-label-md transition-colors duration-state-change"
                  >
                    <span className="material-symbols-outlined text-title-sm text-light-secondary" aria-hidden="true">star</span>
                    {reviewLabel}
                  </button>
                )}
                {showCancel && !cancellable && <p className="basis-full text-body-sm text-light-on-surface-variant">Annulation impossible : elle doit être faite au moins 24 h avant la date d'arrivée.</p>}
                {showSuivi && <button type="button" className="inline-flex items-center justify-center px-3.5 py-2 rounded-full border border-light-outline-variant bg-light-surface-container-lowest text-light-primary-container font-label text-label-md hover:bg-light-surface-container-low transition-colors duration-state-change disabled:opacity-60" disabled={cancellingId === r.id} onClick={() => onCancel(r.id)}>{cancellingId === r.id ? 'Annulation…' : 'Annuler'}</button>}
                {showCancel && !showSuivi && cancellable && <button type="button" className="inline-flex items-center justify-center px-3.5 py-2 rounded-full border border-light-outline-variant bg-light-surface-container-lowest text-light-primary-container font-label text-label-md hover:bg-light-surface-container-low transition-colors duration-state-change disabled:opacity-60" disabled={cancellingId === r.id} onClick={() => onCancel(r.id)}>{cancellingId === r.id ? 'Annulation…' : 'Annuler la réservation'}</button>}
              </div>
              {showPay && <button type="button" className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-light-secondary text-light-on-secondary font-label text-label-lg hover:opacity-95 transition-colors duration-state-change disabled:opacity-60" disabled={payingId === r.id} onClick={() => onPay?.(r)}><span className="material-symbols-outlined text-title-sm" aria-hidden="true">credit_card</span>{payingId === r.id ? 'Paiement…' : 'Payer maintenant'}</button>}
            </div>
          </div>
        </div>
      </article>
    );
  };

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
            <div ref={notifRef} className="relative">
              <button id="notif-btn" type="button" aria-label="Notifications" aria-expanded={notifOpen} aria-controls="notifications-panel" onClick={(e) => { e.stopPropagation(); setNotifOpen((v) => !v); }} className="relative inline-flex items-center justify-center w-10 h-10 rounded-full bg-light-surface border border-light-surface-variant text-light-on-surface hover:bg-light-surface-container-low transition-colors duration-state-change">
                <span className="material-symbols-outlined text-title-lg" aria-hidden="true">notifications</span>
                {((unreadMessages > 0) || unreadServerCount > 0) && <span className="absolute top-2 right-2.5 w-2 h-2 rounded-full bg-secondary-60" />}
              </button>
              {notifOpen && (
                <div id="notifications-panel" role="dialog" aria-label="Notifications reçues" className="fixed inset-x-4 top-20 sm:absolute sm:inset-x-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-96 rounded-lg bg-light-surface-container-lowest border border-light-surface-variant shadow-xl z-50 overflow-hidden">
                  <div className="flex items-center justify-between px-4 py-3 border-b border-light-surface-variant bg-light-surface">
                    <div className="flex items-center gap-2">
                      <h3 className="font-headline text-title-sm text-light-primary-container">Notifications</h3>
                      <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-full bg-light-secondary-container text-light-on-secondary-container font-label text-label-md">{unreadServerCount + recentMessages.filter((c) => (c.unread_count ?? 0) > 0).length}</span>
                    </div>
                    <button type="button" onClick={() => {
                      for (const n of clientNotifs) { if (!n.read) onMarkNotifRead(n.id); }
                      setNotifOpen(false);
                    }} className="font-label text-label-md text-light-secondary hover:underline">Tout marquer comme lu</button>
                  </div>
                  <div className="divide-y divide-light-surface-variant max-h-80 overflow-y-auto">
                    {serverNotifs.map((n) => (
                      <button key={n.id} type="button"
                        onClick={() => {
                          if (n.unread) onMarkNotifRead(n.id.slice('client-'.length));
                          setNotifOpen(false);
                          navigate(n.to);
                        }}
                        className={`w-full text-left flex items-start gap-3 px-4 py-3 hover:bg-light-surface-container-low transition-colors duration-state-change ${n.unread ? 'bg-light-secondary-container/25' : ''}`}>
                        <span className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${n.iconClass}`}>
                          <span className="material-symbols-outlined text-title-md" aria-hidden="true">{n.icon}</span>
                        </span>
                        <span className="flex-1 min-w-0 flex flex-col gap-0.5">
                          <span className="flex items-center justify-between gap-2">
                            <span className="font-label text-label-md text-light-on-surface truncate">{n.title}</span>
                            {n.unread && <span className="notif-unread-dot w-2 h-2 rounded-full bg-secondary-60 shrink-0" />}
                          </span>
                          <span className="text-body-sm text-light-on-surface-variant text-pretty">{n.body}</span>
                          {n.date && <span className="text-body-sm text-light-on-surface-variant tabular-nums">{n.date}</span>}
                        </span>
                      </button>
                    ))}
                    {serverNotifs.length === 0 && recentMessages.length === 0 ? <div className="px-4 py-6 text-body-sm text-light-on-surface-variant text-center">Aucune notification pour le moment.</div> : null}
                    {recentMessages.map((c) => {
                      const body = typeof c.last_message === 'string' ? c.last_message : c.last_message?.body;
                      return (
                        <Link key={c.id} to={`${base}/messages`} onClick={() => setNotifOpen(false)} className="w-full text-left flex items-start gap-3 px-4 py-3 hover:bg-light-surface-container-low transition-colors duration-state-change">
                          <span className="w-9 h-9 rounded-full bg-primary-95 text-light-primary-container flex items-center justify-center shrink-0"><span className="material-symbols-outlined text-title-md" aria-hidden="true">chat_bubble</span></span>
                          <span className="flex-1 min-w-0 flex flex-col gap-0.5">
                            <span className="font-label text-label-md text-light-on-surface truncate">{c.room?.title || 'Nouveau message'}</span>
                            <span className="text-body-sm text-light-on-surface-variant text-pretty truncate">{body || 'Ouvrir la conversation'}</span>
                          </span>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
            <div ref={profileRef} className="relative">
              <button
                type="button"
                aria-label={fullName}
                aria-haspopup="menu"
                aria-expanded={profileOpen}
                onClick={() => setProfileOpen((v) => !v)}
                className="flex items-center gap-2.5 pl-1 pr-3 py-1 rounded-full bg-light-surface border border-light-surface-variant hover:bg-light-surface-container-low transition-colors duration-state-change"
              >
                <span className="w-8 h-8 rounded-full bg-light-secondary text-light-on-secondary font-headline text-title-sm flex items-center justify-center overflow-hidden">{avatarUrl ? <img src={avatarUrl} alt="" className="w-8 h-8 rounded-full object-cover" /> : initialsOf(fullName)}</span>
                <span className="hidden sm:inline font-label text-label-md text-light-on-surface">{fullName.split(' ')[0]}</span>
                <span className="material-symbols-outlined text-title-sm text-light-on-surface-variant" aria-hidden="true">expand_more</span>
              </button>
              {profileOpen && (
                <div role="menu" className="absolute right-0 top-full mt-2 w-56 rounded-lg bg-light-surface-container-lowest border border-light-surface-variant shadow-xl z-50 overflow-hidden">
                  <div className="px-4 py-3 border-b border-light-surface-variant">
                    <p className="font-label text-label-md text-light-on-surface truncate">{fullName}</p>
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
        {/* Une erreur réseau doit être annoncée agressivement (role=alert) ;
            les simples confirmations restent polies (role=status). */}
        {(error || cancelNotice || reviewSuccess) && <div className="rounded-lg bg-light-error-container text-light-on-error-container px-4 py-3 text-body-sm" role={error ? 'alert' : 'status'}>{error || cancelNotice || reviewSuccess}</div>}

        <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-lg bg-light-primary-container text-light-on-primary flex items-center justify-center shrink-0"><span className="material-symbols-outlined text-title-lg" aria-hidden="true">luggage</span></div>
              <h1 className="font-headline text-display-lg-mobile sm:text-headline-lg text-light-on-surface">Mes réservations</h1>
            </div>
            <p className="text-body-md text-light-on-surface-variant text-pretty">Retrouvez toutes vos réservations et gérez vos séjours en toute simplicité.</p>
          </div>
          <Link to={`${base}/contact`} className="self-start sm:self-auto inline-flex items-center gap-2 px-4 py-2 rounded-full bg-light-surface-container-lowest border border-light-surface-variant text-light-primary-container font-label text-label-md hover:bg-light-surface-container-low transition-colors duration-state-change">
            <span className="material-symbols-outlined text-title-sm text-light-secondary" aria-hidden="true">help</span>
            <span>Besoin d'aide ?</span>
          </Link>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
          <div className="lg:col-span-8 flex flex-col gap-gutter-md">
            <div role="tablist" aria-label="Filtrer par statut de séjour" className="rounded-lg bg-light-surface-container-lowest p-1.5 shadow-sm flex items-center gap-1 overflow-x-auto">
              {tabs.map((t) => {
                const active = tab === t.id;
                const count = counts[t.id];
                return (
                  <button key={t.id} role="tab" aria-selected={active} type="button" onClick={() => setTab(t.id)} className={`flex-1 min-w-fit inline-flex items-center justify-center gap-2 px-4 py-2 rounded-md font-label text-label-md transition-colors duration-state-change ${active ? 'bg-light-primary-container text-light-on-primary' : 'text-light-on-surface-variant hover:bg-light-surface-container-low'}`}>
                    <span>{t.label}</span>
                    <span className={active ? 'px-1.5 py-0.5 rounded-full bg-light-secondary text-light-on-secondary font-label text-label-md tabular-nums' : 'tabular-nums'}>{count}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 flex-1">
                <label className="flex items-center gap-2 px-3 py-2 rounded-md bg-light-surface-container-lowest border border-light-surface-variant">
                  <span className="material-symbols-outlined text-title-sm text-light-primary-container shrink-0" aria-hidden="true">calendar_today</span>
                  <select aria-label="Filtrer par date" value={periode} onChange={(e) => setPeriode(e.target.value)} className="border-0 p-0 pr-6 text-body-sm text-light-on-surface focus:ring-0 bg-transparent w-full">
                    <option value="toutes">Toutes les dates</option>
                    <option value="avenir">Ce mois-ci</option>
                    <option value="30j">Mois prochain</option>
                  </select>
                </label>
                <label className="flex items-center gap-2 px-3 py-2 rounded-md bg-light-surface-container-lowest border border-light-surface-variant">
                  <span className="material-symbols-outlined text-title-sm text-light-secondary shrink-0" aria-hidden="true">location_on</span>
                  <select aria-label="Filtrer par ville" value={ville} onChange={(e) => setVille(e.target.value)} className="border-0 p-0 pr-6 text-body-sm text-light-on-surface focus:ring-0 bg-transparent w-full">
                    <option value="">Toutes les villes</option>
                    {towns.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                </label>
                <label className="flex items-center gap-2 px-3 py-2 rounded-md bg-light-surface-container-lowest border border-light-surface-variant">
                  <span className="material-symbols-outlined text-title-sm text-light-primary-container shrink-0" aria-hidden="true">filter_list</span>
                  <select aria-label="Filtrer par statut" value={statutFilter} onChange={(e) => setStatutFilter(e.target.value)} className="border-0 p-0 pr-6 text-body-sm text-light-on-surface focus:ring-0 bg-transparent w-full">
                    <option value="">Tous les statuts</option>
                    <option value="confirmee">Confirmée</option>
                    <option value="en_attente">Paiement en cours</option>
                  </select>
                </label>
              </div>
              <div className="flex items-center justify-between sm:justify-end gap-2">
                <button type="button" onClick={resetFilters} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-body-sm text-light-on-surface-variant hover:bg-light-surface-container-low transition-colors duration-state-change">
                  <span className="material-symbols-outlined text-title-sm" aria-hidden="true">refresh</span>
                  <span>Réinitialiser</span>
                </button>
                <div className="inline-flex items-center p-1 rounded-md bg-light-surface-container-low">
                  <button type="button" aria-pressed={viewMode === 'list'} onClick={() => setViewMode('list')} className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-sm font-label text-label-md transition-colors duration-state-change ${viewMode === 'list' ? 'bg-light-secondary text-light-on-secondary' : 'text-light-on-surface-variant hover:text-light-primary-container'}`}>
                    <span className="material-symbols-outlined text-title-sm" aria-hidden="true">view_list</span><span>Liste</span>
                  </button>
                  <button type="button" aria-pressed={viewMode === 'calendar'} onClick={() => setViewMode('calendar')} className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-sm font-label text-label-md transition-colors duration-state-change ${viewMode === 'calendar' ? 'bg-light-secondary text-light-on-secondary' : 'text-light-on-surface-variant hover:text-light-primary-container'}`}>
                    <span className="material-symbols-outlined text-title-sm" aria-hidden="true">calendar_month</span><span>Calendrier</span>
                  </button>
                </div>
              </div>
            </div>

            {viewMode === 'list' && (
              <div className="flex flex-col gap-gutter-md">
                {loading ? (
                  <div className="rounded-lg bg-light-surface-container-lowest shadow-sm p-8 text-center text-body-sm text-light-on-surface-variant">Chargement de vos réservations…</div>
                ) : reservations.length === 0 ? (
                  <div className="rounded-lg bg-light-surface-container-lowest shadow-sm p-8 text-center">
                    <span className="material-symbols-outlined text-[40px] text-light-secondary">luggage</span>
                    <p className="font-headline text-title-md text-light-on-surface mt-2">Aucune réservation pour le moment</p>
                    <p className="text-body-sm text-light-on-surface-variant mt-1">Dès que vous réserverez un séjour, il apparaîtra ici.</p>
                    <Link to={homePath} className="mt-4 inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-light-secondary text-light-on-secondary font-label text-label-md">Parcourir les appartements</Link>
                  </div>
                ) : filtered.length === 0 ? (
                  <div className="rounded-lg bg-light-surface-container-lowest shadow-sm p-8 text-center">
                    <p className="font-headline text-title-md text-light-on-surface">Aucune réservation ne correspond à vos filtres.</p>
                    <button type="button" onClick={resetFilters} className="mt-2 text-body-sm text-light-secondary hover:underline">Réinitialiser les filtres</button>
                  </div>
                ) : filtered.map(renderCard)}
              </div>
            )}
            {viewMode === 'calendar' && (
              <ClientReservationsCalendar reservations={reservations} todayIso={todayIso} onDetail={(r) => navigate(r.room_id ? `${base}/chambre/${r.room_id}` : `${base}/recherche`)} onPay={onPay} />
            )}

            {!reviewsError && reviewable.length > 0 && !reviewForm && (
              <div className="rounded-lg bg-light-surface-container-low border border-light-surface-variant px-4 py-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="material-symbols-outlined text-title-md text-secondary-60" style={{ fontVariationSettings: "'FILL' 1" }} aria-hidden="true">star</span>
                  <p className="text-body-sm text-light-on-surface">Vous avez {reviewable.length} séjour(s) confirmé(s) que vous pouvez noter après votre départ.</p>
                </div>
              </div>
            )}
            {reviewsError && <p className="rounded-lg bg-primary-95 text-light-primary-container px-4 py-3 text-body-sm" role="status">Impossible de charger vos avis.</p>}
          </div>

          <aside aria-label="Récapitulatif et actions rapides" className="lg:col-span-4 flex flex-col gap-gutter-md">
            <section className="rounded-lg bg-light-primary-container text-light-on-primary p-gutter-md flex flex-col gap-3 shadow-md">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-title-md text-secondary-60" aria-hidden="true">event_upcoming</span>
                  <h2 className="font-headline text-title-md text-light-on-primary">Vos prochaines réservations</h2>
                </div>
              </div>
              {nextStay ? (
                <Link to={nextStay.room_id ? `${base}/chambre/${nextStay.room_id}` : `${base}/recherche`} className="rounded-md bg-primary-20/80 p-3 flex items-center gap-3 hover:bg-primary-20 transition-colors duration-state-change">
                  <img src={nextStay.room?.img || STAY_IMG} alt="" className="w-16 h-16 rounded-md object-cover shrink-0" />
                  <div className="flex flex-col min-w-0 flex-1 gap-0.5">
                    <span className="font-headline text-title-sm text-light-on-primary truncate">{titleOf(nextStay)}</span>
                    <span className="text-body-sm text-primary-90 truncate">{cityOf(nextStay) || cityLabel}</span>
                    <span className="text-body-sm text-primary-90 tabular-nums">{stayDatesLabel(nextStay)}</span>
                    <span className="font-label text-label-md text-secondary-90 tabular-nums">{nextStay.montant != null ? `${formatPrice(nextStay.montant)} FCFA / nuit` : 'Prix communiqué par le gérant'}</span>
                  </div>
                  <span className="material-symbols-outlined text-title-md text-primary-90 shrink-0" aria-hidden="true">chevron_right</span>
                </Link>
              ) : (
                <p className="text-body-sm text-primary-90">{loading ? 'Chargement…' : 'Aucune réservation à venir pour le moment.'}</p>
              )}
            </section>

            <section className="rounded-lg bg-light-surface-container-lowest p-gutter-md shadow-sm flex flex-col gap-3">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-title-md text-light-primary-container" aria-hidden="true">analytics</span>
                <h2 className="font-headline text-title-md text-light-on-surface">Récapitulatif</h2>
              </div>
              <dl className="flex flex-col gap-2.5 text-body-sm">
                {[
                  { label: 'Total des réservations', count: counts.toutes, cls: 'text-light-on-surface' },
                  { label: 'À venir', count: counts.avenir, cls: 'text-light-secondary' },
                  { label: 'En cours', count: counts.encours, cls: 'text-light-on-surface' },
                  { label: 'Terminées', count: counts.terminees, cls: 'text-light-on-surface' },
                  { label: 'Annulées', count: counts.annulees, cls: 'text-light-on-surface' },
                ].map((row) => (
                  <div key={row.label} className="flex items-center justify-between">
                    <dt className="text-light-on-surface-variant">{row.label}</dt>
                    <dd className={`font-headline text-title-sm tabular-nums ${row.cls}`}>{row.count}</dd>
                  </div>
                ))}
              </dl>
            </section>

            <section className="rounded-lg bg-light-surface-container-lowest p-gutter-md shadow-sm flex flex-col gap-3">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-title-md text-light-secondary" aria-hidden="true">bolt</span>
                <h2 className="font-headline text-title-md text-light-on-surface">Actions rapides</h2>
              </div>
              {upcoming.slice(0, 2).map((r) => {
                const total = r.montant ? r.montant * nightsOf(r) : null;
                const canPay = !!onPay && canPayReservation(r.payment_status, r.statut);
                if (!canPay || total === null) return null;
                return (
                  <div key={`quick-${r.id}`} className="rounded-md bg-light-surface-container-low p-3 flex flex-col gap-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-label text-label-md text-light-on-surface">{titleOf(r)}</span>
                      <span className="text-body-sm text-light-on-surface-variant tabular-nums">{formatShortDate(r.date_debut)} – {formatShortDate(r.date_fin)}</span>
                    </div>
                    <button type="button" className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full bg-light-secondary text-light-on-secondary font-label text-label-lg hover:opacity-95 transition-colors duration-state-change disabled:opacity-60" disabled={payingId === r.id} onClick={() => onPay?.(r)}>{payingId === r.id ? 'Paiement…' : `Payer ${formatPrice(total)} FCFA`}</button>
                  </div>
                );
              })}
            </section>

            <section className="rounded-lg bg-light-secondary-container p-gutter-md flex flex-col gap-2.5">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-full bg-light-secondary text-light-on-secondary flex items-center justify-center shrink-0"><span className="material-symbols-outlined text-title-md" aria-hidden="true">support_agent</span></div>
                <h2 className="font-headline text-title-sm text-light-on-secondary-container text-balance">Une question sur votre réservation ?</h2>
              </div>
              <p className="text-body-sm text-light-on-secondary-container text-pretty">Notre équipe est là pour vous aider en cas de besoin.</p>
              <Link to={`${base}/contact`} className="w-full inline-flex items-center justify-center px-4 py-2 rounded-full bg-light-primary-container text-light-on-primary font-label text-label-md hover:bg-primary-20 transition-colors duration-state-change">Contacter le support</Link>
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

      {reviewForm && <ReviewForm form={reviewForm} error={reviewError} submitting={reviewSubmitting} submitted={reviewSubmitted} onChange={onChangeReview} onClose={onCloseReview} onSubmit={onSubmitReview} />}

      {taxiModalRes && (
        <TaxiReservationModal
          open
          onClose={() => { setTaxiModalRes(null); void refreshTaxiMissions(); }}
          reservationId={taxiModalRes.id}
          roomId={taxiModalRes.room_id}
          stayTitle={titleOf(taxiModalRes)}
          cityLabel={cityOf(taxiModalRes) || cityLabel}
          defaultDestination={[taxiModalRes.room_title, cityOf(taxiModalRes) || cityLabel].filter(Boolean).join(', ')}
          defaultDate={taxiModalRes.date_debut || new Date().toISOString().slice(0, 10)}
          mission={taxiByReservation[taxiModalRes.id] ?? null}
          onMissionCreated={() => { void refreshTaxiMissions(); }}
        />
      )}
    </div>
  );
}
