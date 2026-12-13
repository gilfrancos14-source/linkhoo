import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  BedDouble,
  CalendarDays,
  ChevronDown,
  ClipboardCheck,
  Crown,
  FileText,
  Home,
  Mail,
  MapPinHouse,
  MessageSquare,
  MessagesSquare,
  PlusCircle,
  UserRound,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';

interface GerantAppSidebarProps {
  gerantPath: string;
  open: boolean;
  onClose: () => void;
}

interface SidebarLink {
  to: string;
  label: string;
  icon: LucideIcon;
  accent?: boolean;
  end?: boolean;
}

const GROUPS: Array<{ title: string; collapsible?: boolean; links: SidebarLink[] }> = [
  {
    title: 'Chambres',
    links: [
      { to: '/chambres', label: 'Toutes les chambres', icon: BedDouble, accent: true, end: true },
      { to: '/chambres/ajouter', label: 'Ajouter une chambre', icon: PlusCircle },
      { to: '/partenaires', label: 'Partenaires', icon: Users },
    ],
  },
  {
    title: 'Réservations',
    links: [
      { to: '/reservations/demandes', label: 'Demandes', icon: CalendarDays, accent: true },
      { to: '/reservations/calendrier', label: 'Calendrier', icon: CalendarDays },
    ],
  },
  {
    title: 'Messages',
    links: [{ to: '/messages/boite-reception', label: 'Boîte de réception', icon: Mail, accent: true }],
  },
  {
    title: 'Vérification',
    collapsible: true,
    links: [
      { to: '/verification', label: 'Mes documents', icon: FileText },
      { to: '/verification/suivi', label: 'Suivi de vérification', icon: ClipboardCheck },
    ],
  },
  {
    title: 'Profil',
    collapsible: true,
    links: [{ to: '/profil', label: 'Mes informations', icon: UserRound }],
  },
  {
    title: 'Premium',
    links: [{ to: '/premium', label: 'Mon abonnement', icon: Crown, accent: true }],
  },
];

export default function GerantAppSidebar({ gerantPath, open, onClose }: GerantAppSidebarProps) {
  const withBase = (path: string) => `${gerantPath}${path}`;
  const location = useLocation();
  const navigate = useNavigate();
  const inboxBase = withBase('/messages/boite-reception');
  const onInbox = location.pathname.startsWith(inboxBase);
  const onThread = onInbox && location.pathname !== inboxBase;

  return (
    <>
      {open && (
        <div
          className="fixed inset-0 z-30 bg-midnight-blue/60 lg:hidden"
          aria-hidden="true"
          onClick={onClose}
        />
      )}

      <aside
        aria-label="Navigation principale"
        className={`fixed inset-y-0 left-0 z-40 flex w-[264px] shrink-0 transform flex-col justify-between overflow-y-auto border-r border-dark-outline-variant bg-light-primary p-gutter-md text-light-on-primary transition-transform duration-surface-enter ease-surface-enter dark:bg-dark-surface-container-lowest lg:static lg:translate-x-0 ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex flex-col gap-gutter-md">
          <div className="flex items-center justify-between border-b border-dark-outline-variant px-2 pb-gutter-md">
            <NavLink
              to={gerantPath}
              end
              className="flex items-center gap-gutter-sm rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-orange"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-accent-orange text-light-primary">
                <MapPinHouse size={24} strokeWidth={2} aria-hidden="true" />
              </span>
              <span className="flex flex-col">
                <span className="font-headline text-title-lg leading-tight text-light-on-primary">
                  Linkehoo
                </span>
                <span className="text-label-sm text-light-on-primary-container">
                  Hôtel &amp; Appart Meublé
                </span>
              </span>
            </NavLink>
            <button
              type="button"
              aria-label="Fermer le menu"
              onClick={onClose}
              className="inline-flex h-9 w-9 items-center justify-center rounded-md text-light-on-primary-container transition-colors duration-state-change hover:bg-light-primary-container hover:text-light-on-primary lg:hidden"
            >
              <X size={20} aria-hidden="true" />
            </button>
          </div>

          <nav className="flex flex-col gap-gutter-md pt-1" aria-label="Menu du gérant">
            <NavLink
              to={gerantPath}
              end
              className={({ isActive }) =>
                `flex items-center justify-between rounded-lg px-3 py-2.5 font-label text-label-lg shadow-sm transition-colors duration-state-change ${
                  isActive
                    ? 'bg-accent-orange text-light-primary'
                    : 'text-light-on-primary-container hover:bg-light-primary-container hover:text-light-on-primary'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <span className="flex items-center gap-gutter-sm">
                    <Home
                      size={20}
                      strokeWidth={2}
                      fill={isActive ? 'currentColor' : 'none'}
                      aria-hidden="true"
                    />
                    <span>Aperçu</span>
                  </span>
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-light-primary"
                    aria-hidden="true"
                  />
                </>
              )}
            </NavLink>

            {GROUPS.map((group) => (
              <div className="flex flex-col gap-0.5" key={group.title}>
                <span className="flex items-center justify-between px-3 pb-1 font-label text-label-sm uppercase tracking-wider text-light-on-primary-container/70">
                  {group.title}
                  {group.collapsible && <ChevronDown size={16} aria-hidden="true" />}
                </span>
                {group.links.map((link) => {
                  const Icon = link.icon;
                  const isInboxLink = link.to === '/messages/boite-reception';
                  return (
                    <div key={link.to} className="flex flex-col gap-0.5">
                      <NavLink
                        to={withBase(link.to)}
                        end={link.end}
                        className={({ isActive }) =>
                          `flex items-center rounded-lg px-3 transition-colors duration-state-change ${
                            isActive
                              ? 'justify-between bg-accent-orange py-2.5 font-label text-label-lg text-light-primary shadow-sm'
                              : 'gap-gutter-sm py-2 text-body-md text-light-on-primary-container hover:bg-light-primary-container hover:text-light-on-primary'
                          }`
                        }
                      >
                        {({ isActive }) => (
                          <>
                            <span className="flex min-w-0 items-center gap-gutter-sm">
                              <Icon
                                size={19}
                                className={
                                  link.accent
                                    ? 'text-accent-orange'
                                    : isActive
                                      ? 'text-light-primary'
                                      : 'text-light-on-primary-container'
                                }
                                fill={isActive ? 'currentColor' : 'none'}
                                aria-hidden="true"
                              />
                              <span className="truncate">{link.label}</span>
                            </span>
                            {isActive && (
                              <span
                                className="h-1.5 w-1.5 rounded-full bg-light-primary"
                                aria-hidden="true"
                              />
                            )}
                          </>
                        )}
                      </NavLink>

                      {isInboxLink && onInbox && (
                        <div className="flex flex-col gap-0.5 pl-4 pt-1 xl:hidden">
                          <button
                            type="button"
                            onClick={() => {
                              navigate(inboxBase);
                              onClose();
                            }}
                            className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left font-label text-label-md transition-colors duration-state-change ${
                              !onThread
                                ? 'bg-light-primary-container text-light-on-primary'
                                : 'text-light-on-primary-container hover:bg-light-primary-container hover:text-light-on-primary'
                            }`}
                          >
                            <span className="flex items-center gap-gutter-sm">
                              <MessagesSquare size={18} className="text-accent-orange" aria-hidden="true" />
                              <span>Conversations</span>
                            </span>
                            {!onThread && <span className="h-1.5 w-1.5 rounded-full bg-accent-orange" aria-hidden="true" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (onThread) onClose();
                            }}
                            className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left transition-colors duration-state-change ${
                              onThread
                                ? 'bg-light-primary-container font-label text-label-md text-light-on-primary'
                                : 'font-body text-body-sm text-light-on-primary-container hover:bg-light-primary-container hover:text-light-on-primary'
                            }`}
                          >
                            <span className="flex items-center gap-gutter-sm">
                              <MessageSquare size={18} className={onThread ? 'text-accent-orange' : ''} aria-hidden="true" />
                              <span>Discussion active</span>
                            </span>
                            {onThread && <span className="h-1.5 w-1.5 rounded-full bg-accent-orange" aria-hidden="true" />}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </nav>
        </div>

        <div className="mt-gutter-lg flex flex-col gap-gutter-sm rounded-xl border border-dark-outline-variant bg-light-primary-container p-gutter-md">
          <div className="flex items-center gap-gutter-sm">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-accent-orange text-light-primary">
              <Crown size={18} aria-hidden="true" />
            </span>
            <span className="font-headline text-title-md text-light-on-primary">
              Passez au Premium
            </span>
          </div>
          <p className="text-body-sm text-pretty text-light-on-primary-container">
            Plus de visibilité, plus de réservations !
          </p>
          <NavLink
            to={withBase('/premium')}
            className="inline-flex w-full items-center justify-center gap-gutter-xs rounded-lg bg-accent-orange px-4 py-2 font-label text-label-md text-light-primary transition-colors duration-state-change ease-state-change hover:bg-light-secondary hover:text-light-on-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-on-primary"
          >
            <span>Voir les avantages</span>
            <span aria-hidden="true">→</span>
          </NavLink>
        </div>
      </aside>
    </>
  );
}
