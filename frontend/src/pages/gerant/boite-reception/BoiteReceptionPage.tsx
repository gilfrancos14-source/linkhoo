import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, CheckCheck, ImagePlus, Paperclip, Search, Send, UserCheck } from 'lucide-react';
import { useHomePath } from '../../../hooks/useHomePath';
import { useGerantChrome } from '../../../hooks/useGerantChrome';
import GerantPageFrame from '../../../components/gerant/chrome/GerantPageFrame';
import { apiMessages, type Conversation, type Message } from '../../../lib/api';
import { fetchRoomById, type Room } from '../../../data/rooms';
import { priceWithCurrency } from '../../../lib/roomDisplay';

type TabKey = 'tous' | 'non-lus';

const THREAD_POLL_MS = 12_000;
const INBOX_POLL_MS = 30_000;

const QUICK_REPLIES = [
  { label: 'Oui, parking disponible', text: 'Oui, un parking sécurisé est inclus gratuitement.' },
  { label: 'Check-in dès 14h00', text: "L'arrivée (check-in) est possible à partir de 14h00." },
  { label: 'Bienvenue à Grand-Popo', text: 'Nous sommes ravis de vous accueillir bientôt à Grand-Popo !' },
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

function formatTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}

function formatRelative(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const startOf = (value: Date) =>
    new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const days = Math.round((startOf(now) - startOf(date)) / 86_400_000);
  if (days <= 0) return formatTime(iso);
  if (days === 1) return 'Hier';
  if (days < 7) return date.toLocaleDateString('fr-FR', { weekday: 'short' });
  return date.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
}

function chronological(items: Message[]): Message[] {
  return [...items].sort((a, b) =>
    a.created_at === b.created_at ? a.id.localeCompare(b.id) : a.created_at.localeCompare(b.created_at),
  );
}

function priceLabel(room: Room): string {
  const unit = room.priceUnit?.trim();
  const base = priceWithCurrency(room.priceNum, unit);
  if (!unit) return base;
  return `${base} ${unit.startsWith('/') ? unit : `/ ${unit}`}`;
}

export default function BoiteReceptionPage() {
  const homePath = useHomePath();
  const chrome = useGerantChrome();
  const gerantPath = `${homePath}/gerant`;
  const inboxPath = `${gerantPath}/messages/boite-reception`;
  const demandesPath = `${gerantPath}/reservations/demandes`;

  const navigate = useNavigate();
  const { conversationId } = useParams<{ conversationId: string }>();
  const selectedId = conversationId ?? null;

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [room, setRoom] = useState<Room | null>(null);
  const [loading, setLoading] = useState(true);
  const [threadLoading, setThreadLoading] = useState(false);
  const [error, setError] = useState('');
  const [threadError, setThreadError] = useState('');
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<TabKey>('tous');
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const threadScroll = useRef<HTMLDivElement | null>(null);

  const loadInbox = useCallback(async () => {
    const page = await apiMessages.gerantInbox();
    setError('');
    setConversations(page.items);
  }, []);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    loadInbox()
      .catch(() => {
        if (alive) setError('Impossible de charger vos conversations.');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [loadInbox]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      loadInbox().catch(() => {});
    }, INBOX_POLL_MS);
    return () => window.clearInterval(timer);
  }, [loadInbox]);


  const selected = conversations.find((item) => item.id === selectedId) ?? null;
  const lastMessageId = messages.length > 0 ? messages[messages.length - 1].id : null;

  useEffect(() => {
    if (!selectedId) {
      setMessages([]);
      setThreadLoading(false);
      setThreadError('');
      return;
    }

    let alive = true;
    setMessages([]);
    setReply('');
    setThreadLoading(true);
    setThreadError('');

    const loadThread = async (initial: boolean) => {
      try {
        const items = await apiMessages.listMessages(selectedId);
        if (!alive) return;
        setMessages(chronological(items));

        const hasUnread = items.some((item) => item.sender_role === 'client' && !item.read_at);
        if (hasUnread) {
          await apiMessages.markRead(selectedId).catch(() => null);
          if (!alive) return;
          setConversations((current) =>
            current.map((item) => (item.id === selectedId ? { ...item, unread_count: 0 } : item)),
          );
        }
      } catch {
        if (alive && initial) setThreadError('Impossible de charger les messages.');
      } finally {
        if (alive && initial) setThreadLoading(false);
      }
    };

    void loadThread(true);
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      void loadThread(false);
    }, THREAD_POLL_MS);

    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [selectedId]);

  const roomId = selected?.room?.id;
  useEffect(() => {
    if (!roomId) {
      setRoom(null);
      return;
    }
    let alive = true;
    setRoom(null);
    fetchRoomById(roomId)
      .then((data) => {
        if (alive) setRoom(data);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [roomId]);

  useEffect(() => {
    if (!lastMessageId) return;
    const el = threadScroll.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lastMessageId, selectedId]);

  const total = conversations.length;
  const unread = conversations.reduce((sum, item) => sum + (item.unread_count ?? 0), 0);
  const query = search.trim().toLowerCase();
  const filtered = conversations.filter((item) => {
    if (tab === 'non-lus' && !(item.unread_count ?? 0)) return false;
    if (!query) return true;
    return [item.client_name, item.client_email, item.room?.title, item.last_message?.body]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(query);
  });

  async function handleSend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = reply.trim();
    if (!selectedId || !body || sending) return;
    setSending(true);
    setThreadError('');
    try {
      const sent = await apiMessages.sendMessage(selectedId, body);
      setReply('');
      setMessages((current) => chronological([...current.filter((item) => item.id !== sent.id), sent]));
      await loadInbox();
    } catch {
      setThreadError("Impossible d'envoyer votre message.");
    } finally {
      setSending(false);
    }
  }

  const roomTitle = room?.title ?? selected?.room?.title ?? 'Chambre';
  const clientName = selected?.client_name ?? '—';
  const clientInitials = selected ? initialsOf(selected.client_name) : 'CL';

  return (
    <GerantPageFrame
      gerantPath={gerantPath}
      displayName={chrome.displayName}
      initials={chrome.initials}
      isVerified={chrome.gerant?.is_verified}
      topbarSearch={{
        placeholder: 'Rechercher un message, un voyageur...',
        ariaLabel: 'Rechercher un message ou un voyageur',
        value: search,
        onChange: setSearch,
      }}
    >
      <div className="flex flex-col gap-gutter-sm">
        <nav aria-label="Fil d'Ariane" className="flex items-center gap-1.5 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          <Link to={gerantPath} className="transition-colors hover:text-light-primary dark:hover:text-dark-on-surface">Accueil</Link>
          <span aria-hidden="true">/</span>
          <span>Messages</span>
          <span aria-hidden="true">/</span>
          <span className="font-label text-label-md text-light-primary dark:text-dark-on-surface">Boîte de réception</span>
        </nav>

        <div className="flex flex-col justify-between gap-gutter-sm sm:flex-row sm:items-center">
          <div className="flex flex-col gap-1">
            <h1 className="text-balance font-headline text-display-lg-mobile text-light-primary dark:text-dark-on-surface sm:text-headline-lg">Boîte de réception</h1>
            <p className="text-pretty text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">Échangez directement avec vos voyageurs avant et pendant leur séjour.</p>
          </div>
          <span className="inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full bg-accent-orange-soft px-3 py-1.5 font-label text-label-md text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container">
            <span className="h-2 w-2 rounded-full bg-accent-orange" aria-hidden="true" />
            <span>{unread} message{unread > 1 ? 's' : ''} non lu{unread > 1 ? 's' : ''}</span>
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 items-stretch gap-gutter-md xl:grid-cols-12">
        <section aria-label="Liste des conversations" className={`flex min-h-[540px] flex-col overflow-hidden rounded-xl border border-light-outline-variant bg-light-surface-container-lowest shadow-xs dark:border-dark-outline-variant dark:bg-dark-surface-container-low xl:col-span-4 ${selectedId ? 'max-xl:hidden xl:flex' : ''}`}>
          <div className="flex flex-col gap-gutter-sm border-b border-light-outline-variant p-gutter-md dark:border-dark-outline-variant">
            <div className="flex items-center gap-2" role="tablist" aria-label="Filtrer les messages">
              {([
                { key: 'tous' as const, label: 'Toutes', count: total },
                { key: 'non-lus' as const, label: 'Non lus', count: unread },
              ]).map((item) => {
                const active = tab === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setTab(item.key)}
                    className={`rounded-lg px-3 py-1.5 font-label text-label-sm transition-colors ${active ? 'bg-light-primary text-light-on-primary dark:bg-accent-orange dark:text-light-primary' : 'border border-light-outline-variant bg-light-surface-container-low text-light-on-surface-variant hover:border-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant'}`}
                  >
                    {item.label} ({item.count})
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-2 rounded-lg border border-light-outline-variant bg-light-surface-container-low px-3 transition-colors focus-within:border-accent-orange focus-within:ring-2 focus-within:ring-accent-orange-soft dark:border-dark-outline-variant dark:bg-dark-surface-container dark:focus-within:ring-dark-secondary-container">
              <Search size={18} className="shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden="true" />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                aria-label="Filtrer les conversations"
                placeholder="Rechercher un voyageur..."
                className="w-full min-w-0 bg-transparent py-2 text-body-sm text-light-on-surface placeholder:text-light-on-surface-variant focus:outline-none dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant"
              />
            </div>
          </div>

          <ul className="flex-1 divide-y divide-light-outline-variant overflow-y-auto dark:divide-dark-outline-variant">
            {loading && <li className="p-4 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Chargement des conversations...</li>}
            {error && !loading && <li role="alert" className="p-4 text-body-sm text-light-error dark:text-dark-error">{error}</li>}
            {!loading && !error && total === 0 && (
              <li className="p-4 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Aucune conversation pour le moment. Les clients intéressés par vos chambres vous écriront ici.</li>
            )}
            {!loading && !error && total > 0 && filtered.length === 0 && (
              <li className="p-4 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Aucune conversation ne correspond à vos filtres.</li>
            )}
            {filtered.map((conversation) => {
              const active = conversation.id === selectedId;
              const last = conversation.last_message;
              const unreadCount = conversation.unread_count ?? 0;
              return (
                <li key={conversation.id}>
                  <button
                    type="button"
                    onClick={() => navigate(`${inboxPath}/${conversation.id}`)}
                    className={`flex w-full gap-3 border-l-4 p-4 text-left transition-colors hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container ${active ? 'border-l-accent-orange bg-accent-orange-soft/35 dark:bg-dark-surface-container-high' : 'border-l-transparent'}`}
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-light-primary font-label text-label-sm text-light-on-primary dark:bg-accent-orange dark:text-light-primary">
                      {initialsOf(conversation.client_name)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-start justify-between gap-2">
                        <span className="truncate font-label text-label-md text-light-primary dark:text-dark-on-surface">{conversation.client_name}</span>
                        <span className="shrink-0 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{formatRelative(conversation.last_message_at || conversation.created_at)}</span>
                      </span>
                      <span className="mt-0.5 flex items-center justify-between gap-2">
                        <span className="truncate text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{conversation.room?.title ?? 'Chambre'}</span>
                        {unreadCount > 0 && <span className="inline-flex min-w-[1.25rem] items-center justify-center rounded-full bg-accent-orange px-1.5 py-0.5 font-label text-[11px] text-white">{unreadCount}</span>}
                      </span>
                      <span className="mt-1 block truncate text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {last ? `${last.sender_role === 'gerant' ? 'Vous : ' : ''}${last.body}` : 'Aucun message'}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        <section aria-label="Conversation active" className={`flex min-h-[540px] flex-col overflow-hidden rounded-xl border border-light-outline-variant bg-light-surface-container-lowest shadow-xs dark:border-dark-outline-variant dark:bg-dark-surface-container-low xl:col-span-8 ${!selectedId ? 'max-xl:hidden xl:flex' : ''}`}>
          {selected ? (
            <>
              <header className="flex flex-wrap items-center justify-between gap-gutter-sm border-b border-light-outline-variant px-gutter-md py-3.5 dark:border-dark-outline-variant">
                <div className="flex min-w-0 items-center gap-gutter-sm">
                  <button type="button" onClick={() => navigate(inboxPath)} className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-light-outline-variant text-light-primary hover:bg-light-surface-container-low dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container xl:hidden" aria-label="Retour aux conversations">
                    <ArrowLeft size={18} aria-hidden="true" />
                  </button>
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-light-primary font-headline text-title-md text-light-on-primary dark:bg-accent-orange dark:text-light-primary">{clientInitials}</span>
                  <div className="min-w-0">
                    <h2 className="truncate font-headline text-title-md text-light-primary dark:text-dark-on-surface">{clientName}</h2>
                    <p className="truncate text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {roomTitle}{selected.client_email ? ` · ${selected.client_email}` : ''}
                    </p>
                  </div>
                </div>
                <Link to={demandesPath} className="inline-flex items-center gap-1.5 rounded-lg border border-light-outline-variant bg-light-surface-container-low px-3 py-1.5 font-label text-label-sm text-light-primary transition-colors hover:border-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface">
                  <UserCheck size={16} aria-hidden="true" />
                  <span>Voir la demande</span>
                </Link>
              </header>

              <div className="flex flex-wrap items-center justify-between gap-gutter-sm border-b border-light-outline-variant bg-light-surface-container-low px-gutter-md py-2.5 dark:border-dark-outline-variant dark:bg-dark-surface-container">
                <div className="flex min-w-0 items-center gap-2.5">
                  {room?.img ? (
                    <img src={room.img} alt="" className="h-10 w-10 shrink-0 rounded-lg border border-light-outline-variant object-cover dark:border-dark-outline-variant" />
                  ) : (
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant">
                      <Paperclip size={16} aria-hidden="true" />
                    </span>
                  )}
                  <div className="min-w-0">
                    <p className="truncate font-label text-label-sm text-light-primary dark:text-dark-on-surface">{roomTitle}</p>
                    <p className="truncate font-mono text-label-sm tabular-nums text-light-on-secondary-container dark:text-accent-orange">
                      {room ? `${priceLabel(room)} · ${room.chambres} chambre${room.chambres > 1 ? 's' : ''}` : 'Détails de la chambre indisponibles'}
                    </p>
                  </div>
                </div>
                {room && (
                  <Link to={`/chambre/${room.id}`} className="font-label text-label-sm text-light-on-secondary-container hover:text-accent-orange dark:text-accent-orange">
                    Voir l’annonce
                  </Link>
                )}
              </div>

              <div ref={threadScroll} className="flex-1 space-y-4 overflow-y-auto bg-light-surface-container-low/40 p-gutter-md dark:bg-dark-surface/40 sm:p-gutter-lg">
                {threadLoading && <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Chargement des messages...</p>}
                {!threadLoading && messages.length === 0 && <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Aucun message pour le moment. Écrivez le premier message.</p>}
                {messages.map((message) =>
                  message.sender_role === 'gerant' ? (
                    <div key={message.id} className="flex justify-end">
                      <div className="flex max-w-[85%] flex-col items-end gap-1 sm:max-w-[72%]">
                        <div className="rounded-2xl rounded-br-sm bg-light-primary px-4 py-2.5 text-body-md text-light-on-primary shadow-xs dark:bg-accent-orange dark:text-light-primary">
                          <p className="whitespace-pre-line text-pretty">{message.body}</p>
                        </div>
                        <div className="inline-flex items-center gap-1 text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          <time>{formatTime(message.created_at)}</time>
                          <span role="img" aria-label={message.read_at ? 'Lu' : 'Envoyé'} className={message.read_at ? 'text-accent-orange' : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'}>
                            <CheckCheck size={14} aria-hidden="true" />
                          </span>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div key={message.id} className="flex max-w-[86%] items-end gap-2 self-start sm:max-w-[75%]">
                      <span className="mb-5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-light-surface-container-high font-label text-label-sm text-light-primary dark:bg-dark-surface-container-high dark:text-dark-on-surface">{clientInitials}</span>
                      <div className="flex flex-col items-start gap-1">
                        <div className="rounded-2xl rounded-bl-sm border border-light-outline-variant bg-light-surface-container-lowest px-4 py-2.5 text-body-md text-light-on-surface shadow-xs dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface">
                          <p className="whitespace-pre-line text-pretty">{message.body}</p>
                        </div>
                        <time className="text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{formatTime(message.created_at)}</time>
                      </div>
                    </div>
                  ),
                )}
              </div>

              {threadError && <p role="alert" className="px-gutter-md pb-2 text-body-sm text-light-error dark:text-dark-error">{threadError}</p>}

              <footer className="flex flex-col gap-gutter-sm border-t border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Réponses rapides :</span>
                  {QUICK_REPLIES.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => setReply(item.text)}
                      className="rounded-full border border-light-outline-variant bg-light-surface-container-low px-2.5 py-1 font-label text-label-sm text-light-primary transition-colors hover:border-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                <form className="flex items-center gap-gutter-sm" onSubmit={handleSend}>
                  <button
                    type="button"
                    aria-label="Joindre une photo"
                    className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-light-outline-variant bg-light-surface-container-low text-light-on-surface-variant transition-colors hover:border-accent-orange hover:text-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface"
                  >
                    <ImagePlus size={20} aria-hidden="true" />
                  </button>
                  <input
                    type="text"
                    value={reply}
                    onChange={(event) => setReply(event.target.value)}
                    aria-label="Écrire votre message"
                    placeholder="Écrivez votre message..."
                    className="flex-1 rounded-lg border border-light-outline-variant bg-light-surface-container-low px-3.5 py-2.5 text-body-md text-light-on-surface placeholder:text-light-on-surface-variant transition-colors focus:border-accent-orange focus:bg-light-surface-container-lowest focus:outline-none focus:ring-2 focus:ring-accent-orange-soft dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus:bg-dark-surface-container-high dark:focus:ring-dark-secondary-container"
                  />
                  <button
                    type="submit"
                    disabled={sending || !reply.trim()}
                    aria-label="Envoyer"
                    className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-accent-orange px-4 text-light-primary shadow-xs transition-colors hover:bg-light-secondary hover:text-light-on-primary disabled:opacity-50"
                  >
                    <span className="hidden font-label text-label-md sm:inline">Envoyer</span>
                    <Send size={18} aria-hidden="true" />
                  </button>
                </form>
              </footer>
            </>
          ) : (
            <div className="grid flex-1 place-items-center p-6 text-center">
              <div>
                <p className="font-headline text-title-md text-light-primary dark:text-dark-on-surface">Sélectionnez une conversation</p>
                <p className="mt-2 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Les messages échangés avec vos clients apparaîtront ici.</p>
              </div>
            </div>
          )}
        </section>
      </div>
    </GerantPageFrame>
  );
}
