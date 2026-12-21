import { LogOut, Menu, Moon, Sun } from 'lucide-react';
import { useGerantTheme } from '../../../hooks/useGerantTheme';
import { useGerantSignOut } from '../../../contexts/GerantSessionContext';
import GerantNotificationsPanel from './GerantNotificationsPanel';

interface GerantAppTopbarProps {
  gerantPath: string;
  displayName: string;
  initials: string;
  avatarUrl?: string | null;
  isVerified?: boolean;
  onOpenSidebar: () => void;
}

export default function GerantAppTopbar({
  gerantPath,
  displayName,
  initials,
  avatarUrl,
  isVerified,
  onOpenSidebar,
}: GerantAppTopbarProps) {
  const { isDark, toggleTheme } = useGerantTheme();
  const signOut = useGerantSignOut();

  return (
    <header className="sticky top-0 z-20 flex items-center justify-between gap-gutter-md border-b border-light-outline-variant bg-light-surface-container-lowest px-gutter-md py-3 transition-colors duration-state-change dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface sm:px-gutter-lg">
      <div className="flex min-w-0 items-center gap-gutter-sm">
        <button
          type="button"
          onClick={onOpenSidebar}
          aria-label="Ouvrir le menu de navigation"
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-light-surface-container text-light-primary transition-colors hover:bg-light-surface-container-high dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high lg:hidden"
        >
          <Menu size={22} aria-hidden="true" />
        </button>
      </div>

      <div className="flex shrink-0 items-center gap-gutter-sm">
        <button
          type="button"
          aria-pressed={isDark}
          aria-label={isDark ? 'Passer en mode clair' : 'Passer en mode sombre'}
          onClick={toggleTheme}
          className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-light-outline-variant bg-light-surface-container-lowest text-light-primary transition-colors duration-state-change hover:border-accent-orange hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-accent-orange dark:hover:bg-dark-surface-container-high"
        >
          {isDark ? <Sun size={20} aria-hidden="true" /> : <Moon size={20} aria-hidden="true" />}
        </button>

        <GerantNotificationsPanel gerantPath={gerantPath} />

        <div className="flex items-center gap-gutter-sm rounded-full border border-light-outline-variant bg-light-surface-container-low py-1.5 pl-2 pr-2 dark:border-dark-outline-variant dark:bg-dark-surface-container sm:pr-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-light-primary font-label text-label-md text-light-on-primary dark:bg-accent-orange dark:text-light-primary">
            {avatarUrl ? <img src={avatarUrl} alt="" className="h-full w-full object-cover" /> : initials}
          </span>
          <div className="hidden flex-col leading-tight md:flex">
            <span className="font-label text-label-md text-light-primary dark:text-dark-on-surface">
              {displayName}
            </span>
            <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Gérant{isVerified ? ' vérifié' : ''}
            </span>
          </div>
          <button
            type="button"
            aria-label="Se déconnecter"
            title="Se déconnecter"
            onClick={() => {
              if (signOut) void signOut();
            }}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-light-on-surface-variant transition-colors hover:bg-accent-orange-soft hover:text-light-on-secondary-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:hover:text-accent-orange"
          >
            <LogOut size={18} aria-hidden="true" />
          </button>
        </div>
      </div>
    </header>
  );
}
