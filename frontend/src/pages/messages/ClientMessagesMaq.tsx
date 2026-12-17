import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useClerk } from '@clerk/clerk-react';
import { isMarketCode, marketByCode } from '../../config/markets';
import { apiMessages, apiReviews, apiRooms, type Conversation, type Message, type RoomData } from '../../lib/api';
import { formatPrice } from '../../lib/roomDisplay';
import { clearSessionCaches } from '../../lib/pwaCleanup';
import ClientSidebar from '../../components/client/ClientSidebar';
import ClientSidebarToggle from '../../components/client/ClientSidebarToggle';
import type { ClientNotification } from '../../lib/notifications';
import ClientNotifBell from '../client-compte/ClientNotifBell';

/**
 * Espace client — « Mes messages ».
 * Conversion de docs/maquettes/habici-mes-messages.html : le balisage et les
 * classes reprennent la maquette à l'identique (sidebar et topbar incluses) ;
 * la liste et le fil sont branchés sur l'API de messagerie.
 */

const INBOX_POLL_MS = 30_000;
const THREAD_POLL_MS = 12_000;
const PAGE_SIZE = 50;

function Icon({ id, className = '' }: { id: string; className?: string }) {
  return (
    <svg className={`ic ${className}`.trim()} aria-hidden="true">
      <use href={`#cm-${id}`} />
    </svg>
  );
}

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const min = Math.floor(diff / 60_000);
  if (min < 1) return "À l'instant";
  if (min < 60) return `Il y a ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `Il y a ${h} h`;
  const d = Math.floor(h / 24);
  return `Il y a ${d} j`;
}

function messageTime(iso: string): string {
  const date = new Date(iso);
  const today = new Date();
  const sameDay =
    date.getDate() === today.getDate() &&
    date.getMonth() === today.getMonth() &&
    date.getFullYear() === today.getFullYear();
  const hm = date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  if (sameDay) return hm;
  return `${date.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' })} ${hm}`;
}

/** Séparateur de journée affiché au-dessus du premier message du jour. */
function dayLabel(iso: string): string {
  const date = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const same = (a: Date, b: Date) =>
    a.getDate() === b.getDate() && a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear();
  if (same(date, today)) return 'Aujourd’hui';
  if (same(date, yesterday)) return 'Hier';
  return date.toLocaleDateString('fr-FR', { day: '2-digit', month: 'long' });
}

function initialsOf(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0))
    .join('')
    .toUpperCase() || 'C';
}

/** Libellé d'un code marché, ou null si le code serveur est inconnu. */
function marketLabelOf(code: string | null | undefined): string | null {
  if (!isMarketCode(code)) return null;
  return marketByCode(code).label;
}

type BoxTab = 'tous' | 'nonlus';

export interface ClientMessagesMaqProps {
  /** Préfixe des liens de fil, ex. /ci/messages. */
  basePath: string;
  /** Id de la conversation ouverte (route /messages/:conversationId). */
  conversationId?: string;
  homePath: string;
  displayName: string;
  profileFirstName: string;
  profileLastName: string;
  avatarUrl?: string | null;
  /** Nombre total de messages non lus (badge sidebar / topbar). */
  unreadMessages: number;
  /** Notifications serveur pollées par la page parente (cloche). */
  clientNotifs?: ClientNotification[];
  onMarkNotifRead?: (id: string) => void;
}

export default function ClientMessagesMaq({
  basePath,
  conversationId,
  homePath,
  displayName,
  profileFirstName,
  profileLastName,
  avatarUrl,
  unreadMessages,
  clientNotifs,
  onMarkNotifRead,
}: ClientMessagesMaqProps) {
  const navigate = useNavigate();
  const { signOut } = useClerk();

  const [menuOpen, setMenuOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<BoxTab>('tous');
  const [conversationQuery, setConversationQuery] = useState('');
  const [shareFeedback, setShareFeedback] = useState('');

  // ── Boîte de réception ──
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState('');

  // ── Fil de discussion ──
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [latest, setLatest] = useState<Message[]>([]);
  const [older, setOlder] = useState<Message[]>([]);
  const [page, setPage] = useState(1);
  const [threadLoading, setThreadLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasOlder, setHasOlder] = useState(false);
  const [threadError, setThreadError] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  // Fiche de la chambre affichée à droite (prix, note) : la conversation ne
  // transporte que l'id, le titre et la photo — on complète via l'API.
  const [roomDetails, setRoomDetails] = useState<RoomData | null>(null);
  const [roomRating, setRoomRating] = useState<{ avg: number | null; count: number } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const requestIdRef = useRef(0);
  const lastRenderedIdRef = useRef<string | null>(null);
  const preserveScrollRef = useRef<{ height: number; top: number } | null>(null);
  const scrollToBottomRef = useRef(true);
  // Champ de message : mis au point dès l'ouverture du fil (ex. clic
  // « Contacter l'hôte » depuis la fiche chambre → chat déjà ouvert et prêt
  // à être écrit).
  const messageInputRef = useRef<HTMLInputElement>(null);

  const profilePath = `${homePath}/compte?view=profile`;
  const staysPath = `${homePath}/compte?view=stays`;
  const messagesPath = `${homePath}/messages`;
  const searchPath = `${homePath}/recherche`;
  

  const fullName = [profileFirstName, profileLastName].filter(Boolean).join(' ') || displayName || 'Client';

  const handleSignOut = async () => {
    void clearSessionCaches();
    await signOut();
    navigate(homePath);
  };

  const handleSearch = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = query.trim();
    navigate(trimmed ? `${searchPath}?q=${encodeURIComponent(trimmed)}` : searchPath);
  };

  /* ── Liste des conversations (poll 30 s) ── */
  const loadInbox = useCallback(async () => {
    const pageData = await apiMessages.inbox();
    setConversations(pageData.items);
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadInbox()
      .catch(() => {
        if (!cancelled) setListError('Impossible de charger vos conversations.');
      })
      .finally(() => {
        if (!cancelled) setListLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadInbox]);

  useEffect(() => {
    const tick = () => {
      if (document.visibilityState !== 'visible') return;
      loadInbox().catch(() => {});
    };
    const interval = setInterval(tick, INBOX_POLL_MS);
    return () => clearInterval(interval);
  }, [loadInbox]);

  /* ── Fil de discussion (poll 12 s) ── */
  const activeConversation = useMemo(
    () => conversations.find((item) => item.id === conversationId) ?? conversation,
    [conversations, conversationId, conversation],
  );

  // Fusion page 1 + pages anciennes, dédupliquée par id (le poll remplace la
  // page 1 ; une page ancienne peut contenir des messages qui y figurent
  // encore — la version la plus récente gagne, construite en dernier).
  const ordered = [...older, ...latest];
  const messagesById = new Map<string, Message>();
  for (const message of ordered) messagesById.set(message.id, message);
  const messages = [...messagesById.values()].sort((a, b) =>
    a.created_at === b.created_at
      ? a.id.localeCompare(b.id)
      : a.created_at.localeCompare(b.created_at),
  );
  const firstMessageId = messages[0]?.id ?? null;
  const newestMessageId = messages[messages.length - 1]?.id ?? null;

  const loadLatest = useCallback(async () => {
    if (!conversationId) return;
    const requestId = ++requestIdRef.current;
    const [conv, msgs] = await Promise.all([
      apiMessages.getConversation(conversationId),
      apiMessages.listMessages(conversationId, 1),
    ]);
    if (requestId !== requestIdRef.current) return;

    const newestId = msgs[0]?.id ?? null;
    if (newestId && newestId !== lastRenderedIdRef.current) {
      const el = scrollRef.current;
      const nearBottom = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      scrollToBottomRef.current = lastRenderedIdRef.current === null || nearBottom;
    }

    setConversation(conv);
    setLatest(msgs);
    setHasOlder(msgs.length >= PAGE_SIZE);

    const hasUnread = msgs.some((message) => message.sender_role !== 'client' && !message.read_at);
    if (hasUnread) {
      await apiMessages.markRead(conversationId).catch(() => {});
      if (requestId !== requestIdRef.current) return;
      const refreshed = await apiMessages.listMessages(conversationId, 1).catch(() => null);
      if (refreshed && requestId === requestIdRef.current) setLatest(refreshed);
    }
  }, [conversationId]);

  useEffect(() => {
    if (!conversationId) {
      setConversation(null);
      setLatest([]);
      setOlder([]);
      setThreadError('');
      setDraft('');
      return;
    }
    let cancelled = false;
    lastRenderedIdRef.current = null;
    preserveScrollRef.current = null;
    scrollToBottomRef.current = true;
    setThreadLoading(true);
    setThreadError('');
    setLatest([]);
    setOlder([]);
    setPage(1);
    loadLatest()
      .catch(() => {
        if (!cancelled) setThreadError('Conversation introuvable');
      })
      .finally(() => {
        if (!cancelled) setThreadLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadLatest, conversationId]);

  // Polling : uniquement tant que l'onglet est visible (un onglet en
  // arrière-plan ne doit ni consommer de quota ni écrire de read_at).
  useEffect(() => {
    if (!conversationId) return;
    const tick = () => {
      if (document.visibilityState !== 'visible') return;
      loadLatest().catch(() => {});
    };
    const interval = setInterval(tick, THREAD_POLL_MS);
    return () => clearInterval(interval);
  }, [loadLatest, conversationId]);

  // Remonter dans le fil ne doit pas être annulé par un rechargement ni par
  // l'ajout de messages plus anciens : on restaure la position relative, et on
  // ne colle au bas que pour un nouveau message ou le premier chargement.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const keep = preserveScrollRef.current;
    if (keep) {
      preserveScrollRef.current = null;
      el.scrollTop = keep.top + (el.scrollHeight - keep.height);
    } else if (scrollToBottomRef.current) {
      el.scrollTop = el.scrollHeight;
      scrollToBottomRef.current = false;
    }
    lastRenderedIdRef.current = newestMessageId;
  }, [messages.length, firstMessageId, newestMessageId]);

  const loadOlder = async () => {
    if (!conversationId) return;
    const nextPage = page + 1;
    const el = scrollRef.current;
    const keep = el ? { height: el.scrollHeight, top: el.scrollTop } : null;
    const known = new Set(messages.map((message) => message.id));
    setLoadingOlder(true);
    scrollToBottomRef.current = false;
    try {
      const msgs = await apiMessages.listMessages(conversationId, nextPage);
      if (keep && msgs.some((message) => !known.has(message.id))) {
        preserveScrollRef.current = keep;
      }
      setOlder((prev) => [...msgs, ...prev]);
      setPage(nextPage);
      setHasOlder(msgs.length >= PAGE_SIZE);
    } catch {
      // silencieux : le bouton reste utilisable
    } finally {
      setLoadingOlder(false);
    }
  };

  const handleSend = async (event: FormEvent) => {
    event.preventDefault();
    if (!conversationId) return;
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    setThreadError('');
    try {
      const sent = await apiMessages.sendMessage(conversationId, body);
      scrollToBottomRef.current = true;
      setLatest((prev) => [sent, ...prev.filter((message) => message.id !== sent.id)]);
      setDraft('');
    } catch {
      setThreadError('Envoi impossible, veuillez réessayer.');
    } finally {
      setSending(false);
    }
  };

  const handleShare = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setShareFeedback('Lien copié dans le presse-papiers.');
    } catch {
      setShareFeedback('Impossible de copier le lien.');
    }
    window.setTimeout(() => setShareFeedback(''), 2500);
  };

  /* ── Dérivés pour l'affichage ── */
  const unreadCount = useMemo(
    () => conversations.reduce((sum, item) => sum + (item.unread_count ?? 0), 0),
    [conversations],
  );

  const visibleConversations = useMemo(() => {
    const needle = conversationQuery.trim().toLowerCase();
    return conversations.filter((item) => {
      if (tab === 'nonlus' && (item.unread_count ?? 0) === 0) return false;
      if (!needle) return true;
      const haystack = [item.room?.title ?? '', item.last_message?.body ?? '']
        .join(' ')
        .toLowerCase();
      return haystack.includes(needle);
    });
  }, [conversations, tab, conversationQuery]);

  const activeRoom = activeConversation?.room ?? null;
  const activeRoomPath = activeRoom?.id ? `${homePath}/chambre/${activeRoom.id}` : searchPath;

  // Détails complémentaires de la chambre (prix, note) pour le panneau droit.
  useEffect(() => {
    const roomId = activeConversation?.room?.id;
    if (!roomId) {
      setRoomDetails(null);
      setRoomRating(null);
      return;
    }
    let cancelled = false;
    apiRooms
      .get(roomId)
      .then((room) => {
        if (!cancelled) setRoomDetails(room);
      })
      .catch(() => {
        if (!cancelled) setRoomDetails(null);
      });
    apiReviews
      .listByRoom(roomId)
      .then((response) => {
        if (!cancelled) setRoomRating({ avg: response.room_avg, count: response.room_count });
      })
      .catch(() => {
        if (!cancelled) setRoomRating(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeConversation?.room?.id]);

  const roomPriceValue = roomDetails?.price
    ? formatPrice(roomDetails.price_num > 0 ? roomDetails.price_num : roomDetails.price)
    : '';
  const roomPriceUnit = roomDetails?.price_unit || 'nuit';

  const tabs: { id: BoxTab; label: string; count: number | null }[] = [
    { id: 'tous', label: 'Tous', count: conversations.length },
    { id: 'nonlus', label: 'Non lus', count: unreadCount },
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
            <Link to={`${homePath}/compte`} className="flex items-center gap-2.5">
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
            {[
              { label: 'Accueil', icon: 'home', href: `${homePath}/compte`, active: false },
              { label: 'Mes séjours', icon: 'luggage', href: staysPath, active: false },
              { label: 'Messages', icon: 'chat_bubble', href: messagesPath, active: true, dot: unreadMessages > 0 },
              { label: 'Mes favoris', icon: 'favorite', href: `${homePath}/compte?view=favorites`, active: false },
              { label: 'Mon profil', icon: 'person', href: profilePath, active: false },
            ].map((item) => (
              <Link key={item.label} to={item.href} aria-current={item.active ? 'page' : undefined} className={item.active ? 'inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-light-primary-container text-light-on-primary font-label text-label-md transition-colors duration-state-change' : 'inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-light-on-surface-variant hover:text-light-primary-container font-label text-label-md transition-colors duration-state-change'}>
                <span className="material-symbols-outlined text-title-sm" style={item.active ? { fontVariationSettings: "'FILL' 1" } : undefined} aria-hidden="true">{item.icon}</span>
                <span>{item.label}</span>
                {item.dot ? <span className="px-1.5 py-0.5 rounded-full bg-light-secondary text-light-on-secondary font-label text-label-md tabular-nums">{unreadMessages}</span> : null}
              </Link>
            ))}
          </nav>
          <div className="flex items-center gap-2.5">
            <div className="relative">
              <ClientNotifBell
                clientNotifs={clientNotifs ?? []}
                onMarkNotifRead={onMarkNotifRead ?? (() => {})}
                extraUnreadCount={unreadMessages}
              />
            </div>
            <div className="relative">
              <button type="button" aria-label={fullName} onClick={() => setProfileOpen((v) => !v)} className="flex items-center gap-2.5 pl-1 pr-3 py-1 rounded-full bg-light-surface border border-light-surface-variant hover:bg-light-surface-container-low transition-colors duration-state-change">
                <span className="avatar w-8 h-8 rounded-full bg-light-secondary text-light-on-secondary font-headline text-title-sm flex items-center justify-center overflow-hidden">{avatarUrl ? <img src={avatarUrl} alt="" className="w-8 h-8 rounded-full object-cover" /> : initialsOf(fullName)}</span>
                <span className="hidden sm:inline font-label text-label-md text-light-on-surface">{fullName.split(' ')[0]}</span>
                <span className="sr-only">{fullName}</span>
                <span className="material-symbols-outlined text-title-sm text-light-on-surface-variant" aria-hidden="true">expand_more</span>
              </button>
              {profileOpen && (
                <div role="menu" className="absolute right-0 top-full mt-2 w-56 rounded-lg bg-light-surface-container-lowest border border-light-surface-variant shadow-xl z-50 overflow-hidden">
                  <div className="px-4 py-3 border-b border-light-surface-variant">
                    <p className="font-label text-label-md text-light-on-surface truncate">{fullName}</p>
                  </div>
                  <Link role="menuitem" to={profilePath} onClick={() => setProfileOpen(false)} className="block w-full text-left px-4 py-2.5 text-body-sm text-light-on-surface hover:bg-light-surface-container-low">Mon profil</Link>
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
                {[
                  { label: 'Accueil', icon: 'home', href: `${homePath}/compte`, active: false },
                  { label: 'Mes séjours', icon: 'luggage', href: staysPath, active: false },
                  { label: 'Messages', icon: 'chat_bubble', href: messagesPath, active: true },
                  { label: 'Mes favoris', icon: 'favorite', href: `${homePath}/compte?view=favorites`, active: false },
                  { label: 'Mon profil', icon: 'person', href: profilePath, active: false },
                ].map((item) => (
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
        <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-lg bg-light-primary-container text-light-on-primary flex items-center justify-center shrink-0"><span className="material-symbols-outlined text-title-lg" aria-hidden="true">chat_bubble</span></div>
              <h1 className="font-headline text-display-lg-mobile sm:text-headline-lg text-light-on-surface">Messagerie</h1>
            </div>
            <p className="text-body-md text-light-on-surface-variant text-pretty">Échangez directement avec vos hôtes et l'assistance Linkehoo.</p>
          </div>
          <Link to={`${homePath}/contact`} className="self-start sm:self-auto inline-flex items-center gap-2 px-4 py-2 rounded-full bg-light-surface-container-lowest border border-light-surface-variant text-light-primary-container font-label text-label-md hover:bg-light-surface-container-low transition-colors duration-state-change">
            <span className="material-symbols-outlined text-title-sm text-light-secondary" aria-hidden="true">support_agent</span>
            <span>Contacter le support</span>
          </Link>
        </section>

        <section aria-label="Boîte de réception" className="flex-1 rounded-lg bg-light-surface-container-lowest shadow-sm overflow-hidden grid grid-cols-1 lg:grid-cols-12">
          {/* Left Conversation List (4 Cols) */}
          <aside className={`lg:col-span-4 border-b lg:border-b-0 lg:border-r border-light-surface-variant flex flex-col ${conversationId ? 'hidden lg:flex' : ''}`}>
            <div className="p-gutter-md border-b border-light-surface-variant flex flex-col gap-3">
              <label className="relative flex items-center w-full">
                <span className="material-symbols-outlined absolute left-3 text-title-md text-light-on-surface-variant pointer-events-none" aria-hidden="true">search</span>
                <input type="search" value={conversationQuery} onChange={(e) => setConversationQuery(e.target.value)} placeholder="Rechercher une conversation..." className="w-full rounded-full border border-light-surface-variant bg-light-surface pl-9 pr-4 py-2 text-body-sm text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary-container focus:ring-2 focus:ring-primary-90 focus:outline-none" />
              </label>
              <button type="button" aria-label="Filtrer" onClick={() => loadInbox().catch(() => {})} className="w-10 h-10 rounded-full border border-light-surface-variant text-light-on-surface-variant hover:bg-light-surface-container-low flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-title-md" aria-hidden="true">filter_list</span>
              </button>
              <div className="flex items-center gap-1.5">
                {tabs.map((entry) => (
                  <button key={entry.id} type="button" onClick={() => setTab(entry.id)} className={`px-3 py-1 rounded-full font-label text-label-md ${tab === entry.id ? 'bg-light-primary-container text-light-on-primary' : 'text-light-on-surface-variant hover:bg-light-surface-container-low'}`}>
                    {entry.label}{entry.count !== null ? ` (${entry.count})` : ''}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex flex-col divide-y divide-light-surface-variant overflow-y-auto">
              {listLoading && <p className="p-gutter-md text-body-sm text-light-on-surface-variant">Chargement…</p>}
              {listError && <p className="p-gutter-md text-body-sm text-light-error" role="alert">{listError}</p>}
              {!listLoading && !listError && visibleConversations.length === 0 && (
                <p className="p-gutter-md text-body-sm text-light-on-surface-variant">{conversations.length === 0 ? 'Aucune conversation pour le moment. Ouvrez-en une depuis la fiche d’une chambre qui vous intéresse.' : 'Aucune conversation ne correspond à votre recherche.'}</p>
              )}
              {visibleConversations.map((item) => {
                const last = item.last_message;
                const mine = last?.sender_role === 'client';
                const body = last?.body ?? 'Aucun message';
                const active = item.id === conversationId;
                const unread = (item.unread_count ?? 0) > 0;
                return (
                  <Link key={item.id} to={`${basePath}/${item.id}`} aria-current={active ? 'true' : undefined} className={`w-full text-left p-gutter-md flex items-start gap-3 transition-colors duration-state-change ${active ? 'bg-light-secondary-container/50 hover:bg-light-secondary-container/70' : 'hover:bg-light-surface-container-low'}`}>
                    <span className={`w-10 h-10 rounded-full font-headline text-title-sm flex items-center justify-center shrink-0 ${active ? 'bg-light-secondary text-light-on-secondary' : 'bg-light-primary-container text-light-on-primary'}`}>{initialsOf(item.room?.title || 'Chambre')}</span>
                    <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-headline text-title-sm text-light-on-surface truncate">{item.room?.title || 'Chambre'}</span>
                        <span className="text-body-sm text-light-on-surface-variant tabular-nums shrink-0">{item.last_message_at ? messageTime(item.last_message_at) : ''}</span>
                      </div>
                      <p className="text-body-sm text-light-on-surface truncate">{mine ? `Vous : ${body}` : body}</p>
                      <div className="flex items-center justify-between mt-1">
                        <span className="font-mono text-mono-sm text-light-primary-container">#{(item.room_id || item.id).slice(0, 6).toUpperCase()}</span>
                        {unread && <span className="w-2.5 h-2.5 rounded-full bg-light-secondary shrink-0" aria-label={`${item.unread_count} non lus`}><span className="sr-only">{item.unread_count}</span></span>}
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          </aside>

          {/* Right Active Conversation Pane (8 Cols) */}
          <div className={`lg:col-span-8 flex flex-col justify-between bg-light-surface-container-lowest ${conversationId ? '' : 'hidden lg:flex'}`}>
            {!conversationId ? (
              <div className="grid flex-1 place-items-center px-6 py-12 text-center">
                <div>
                  <span className="mx-auto w-14 h-14 rounded-full bg-light-surface-container text-light-primary-container flex items-center justify-center"><span className="material-symbols-outlined text-[28px]" aria-hidden="true">chat_bubble</span></span>
                  <p className="mt-4 font-headline text-title-md text-light-on-surface">Sélectionnez une conversation</p>
                  <p className="mt-1 text-body-sm text-light-on-surface-variant">Choisissez un échange dans la liste pour lire et répondre à vos messages.</p>
                </div>
              </div>
            ) : threadError && !conversation ? (
              <div className="grid flex-1 place-items-center px-6 py-12 text-center">
                <div>
                  <Link to={basePath} className="mb-3 inline-flex items-center gap-1 font-label text-label-md text-light-secondary"><span className="material-symbols-outlined text-title-sm" aria-hidden="true">arrow_back</span>Retour aux messages</Link>
                  <p className="text-body-sm text-light-error" role="alert">{threadError}</p>
                </div>
              </div>
            ) : !activeConversation ? (
              <div className="grid flex-1 place-items-center px-6 py-12 text-center"><p className="text-body-sm text-light-on-surface-variant">Chargement…</p></div>
            ) : (
              <>
                <div className="p-gutter-md border-b border-light-surface-variant flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Link to={basePath} className="lg:hidden w-9 h-9 rounded-full border border-light-surface-variant flex items-center justify-center text-light-on-surface-variant shrink-0" aria-label="Retour"><span className="material-symbols-outlined text-title-md" aria-hidden="true">arrow_back</span></Link>
                    <span className="w-10 h-10 rounded-full bg-light-secondary text-light-on-secondary font-headline text-title-sm flex items-center justify-center shrink-0">{initialsOf(activeRoom?.title || 'Chambre')}</span>
                    <div className="flex flex-col min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h2 className="font-headline text-title-md text-light-on-surface truncate">{activeRoom?.title || 'Discussion avec le gérant'}</h2>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-light-success-container text-light-on-success-container font-label text-label-md"><span className="material-symbols-outlined text-title-sm" aria-hidden="true">verified</span><span>Hôte vérifié</span></span>
                      </div>
                      <p className="text-body-sm text-light-on-surface-variant truncate">{marketLabelOf(activeRoom?.market) || 'Échange avec le propriétaire'}</p>
                    </div>
                  </div>
                  <Link to={activeRoomPath} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-light-outline-variant text-light-primary-container font-label text-label-md hover:bg-light-surface-container-low shrink-0 transition-colors duration-state-change">
                    <span className="material-symbols-outlined text-title-sm" aria-hidden="true">luggage</span>
                    <span className="hidden sm:inline">Voir le séjour</span>
                  </Link>
                </div>

                <div className="bg-light-primary-container text-light-on-primary px-gutter-md py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-body-sm text-primary-90">
                    <span className="material-symbols-outlined text-title-sm text-secondary-60" aria-hidden="true">calendar_today</span>
                    <span className="tabular-nums">{roomPriceValue ? `${roomPriceValue} FCFA / ${roomPriceUnit}` : 'Échange avec le propriétaire'}</span>
                  </div>
                  <span className="font-label text-label-md text-secondary-90 tabular-nums">Messagerie sécurisée</span>
                </div>

                <div ref={scrollRef} className="flex-1 p-gutter-md sm:p-gutter-lg flex flex-col gap-4 bg-light-surface overflow-y-auto">
                  {hasOlder && <div className="text-center"><button type="button" onClick={loadOlder} disabled={loadingOlder} className="text-body-sm text-light-secondary hover:underline">{loadingOlder ? 'Chargement…' : 'Charger les messages plus anciens'}</button></div>}
                  {messages.length === 0 && <p className="py-6 text-center text-body-sm text-light-on-surface-variant">Écrivez le premier message au propriétaire.</p>}
                  {messages.map((message, index) => {
                    const mine = message.sender_role === 'client';
                    const previous = messages[index - 1];
                    const showDay = !previous || new Date(previous.created_at).toDateString() !== new Date(message.created_at).toDateString();
                    return (
                      <div key={message.id}>
                        {showDay && <div className="self-center px-3 py-1 rounded-full bg-light-surface-container-low text-body-sm text-light-on-surface-variant tabular-nums">{dayLabel(message.created_at)}</div>}
                        <div className={`${mine ? 'self-end ' : ''}flex items-end gap-2.5 max-w-lg`}>
                          {!mine && <span className="w-8 h-8 rounded-full bg-light-secondary text-light-on-secondary font-label text-label-md flex items-center justify-center shrink-0">{initialsOf(activeRoom?.title || 'Hôte')}</span>}
                          <div className={`${mine ? 'rounded-br-sm bg-light-primary-container text-light-on-primary' : 'rounded-bl-sm bg-light-surface-container-lowest border border-light-surface-variant'} rounded-lg p-3.5 shadow-sm flex flex-col gap-1`}>
                            <p className={`text-body-md text-pretty whitespace-pre-wrap break-words ${mine ? 'text-light-on-primary' : 'text-light-on-surface'}`}>{message.body}</p>
                            <span className={`text-body-sm tabular-nums self-end ${mine ? 'text-primary-90' : 'text-light-on-surface-variant'}`}>{messageTime(message.created_at)}</span>
                          </div>
                          {mine && <span className="w-8 h-8 rounded-full bg-light-primary-container text-light-on-primary font-label text-label-md flex items-center justify-center shrink-0">{initialsOf(fullName)}</span>}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {threadError && <p className="px-gutter-md text-body-sm text-light-error" role="alert">{threadError}</p>}
                <form className="p-gutter-md border-t border-light-surface-variant bg-light-surface-container-lowest flex items-center gap-2.5" onSubmit={handleSend}>
                  <button type="button" aria-label="Joindre un fichier" className="w-10 h-10 rounded-full border border-light-surface-variant text-light-on-surface-variant hover:bg-light-surface-container-low flex items-center justify-center shrink-0"><span className="material-symbols-outlined text-title-md" aria-hidden="true">attach_file</span></button>
                  <input ref={messageInputRef} value={draft} onChange={(e) => setDraft(e.target.value)} type="text" maxLength={2000} placeholder={`Écrire un message à ${activeRoom?.title || 'l’hôte'}...`} className="flex-1 rounded-full border border-light-outline-variant bg-light-surface px-4 py-2.5 text-body-md text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary-container focus:ring-2 focus:ring-primary-90 focus:outline-none" />
                  <button type="submit" aria-label="Envoyer le message" disabled={sending || !draft.trim()} className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-full bg-light-secondary text-light-on-secondary font-label text-label-lg hover:opacity-95 transition-colors duration-state-change shrink-0 disabled:opacity-60">
                    <span className="hidden sm:inline">Envoyer</span>
                    <span className="material-symbols-outlined text-title-md" aria-hidden="true">send</span>
                  </button>
                </form>
              </>
            )}
          </div>
        </section>
      </main>

      <nav aria-label="Navigation inférieure" className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-light-surface-container-lowest border-t border-light-surface-variant px-2 py-2 grid grid-cols-5 items-center">
        {[
          { label: 'Accueil', icon: 'home', href: `${homePath}/compte`, active: false },
          { label: 'Séjours', icon: 'luggage', href: staysPath, active: false },
          { label: 'Messages', icon: 'chat_bubble', href: messagesPath, active: true },
          { label: 'Favoris', icon: 'favorite', href: `${homePath}/compte?view=favorites`, active: false },
          { label: 'Profil', icon: 'person', href: profilePath, active: false },
        ].map((item) => (
          <Link key={item.label} to={item.href} aria-current={item.active ? 'page' : undefined} className={`flex flex-col items-center gap-0.5 ${item.active ? 'text-light-secondary' : 'text-light-on-surface-variant'}`}>
            <span className="material-symbols-outlined text-title-lg" style={item.active ? { fontVariationSettings: "'FILL' 1" } : undefined} aria-hidden="true">{item.icon}</span>
            <span className="font-label text-label-md">{item.label}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}
