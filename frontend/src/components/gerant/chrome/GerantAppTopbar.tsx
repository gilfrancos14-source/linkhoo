import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogOut, Menu, Moon, Search, Sun } from 'lucide-react';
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
  search?: GerantTopbarSearch;
}

export interface GerantTopbarSearch {
  placeholder: string;
  ariaLabel: string;
  value: string;
  onChange: (value: string) => void;
  onSubmit?: () => void;
}

export default function GerantAppTopbar({
  gerantPath,
  displayName,
  initials,
  avatarUrl,
  isVerified,
  onOpenSidebar,
  search,
}: GerantAppTopbarProps) {
  const { isDark, toggleTheme } = useGerantTheme();
  const signOut = useGerantSignOut();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');

  const handleSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (search) {
      search.onSubmit?.();
      return;
    }
    const value = query.trim();
    navigate(`${gerantPath}/chambres${value ? `?q=${encodeURIComponent(value)}` : ''}`);
  };

  return (
    <header className="sticky top-0 z-20 flex items-center justify-between gap-gutter-md border-b border-light-outline-variant bg-light-surface-container-lowest px-gutter-md py-3 transition-colors duration-state-change dark:border-dark-outline-variant dark:bg-dark-surface-container-low sm:px-gutter-lg">
      <div className="flex min-w-0 flex-1 items-center gap-gutter-sm">
        <button
          type="button"
          onClick={onOpenSidebar}
          aria-label="Ouvrir le menu de navigation"
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-light-surface-container text-light-primary transition-colors hover:bg-light-surface-container-high dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high lg:hidden"
        >
          <Menu size={22} aria-hidden="true" />
        </button>

        <form
          role="search"
          onSubmit={handleSearch}
          className="relative flex w-full max-w-md items-center rounded-full border border-light-outline-variant bg-light-surface-container-low px-4 py-2 transition-colors focus-within:border-accent-orange focus-within:bg-light-surface-container-lowest focus-within:ring-2 focus-within:ring-accent-orange-soft dark:border-dark-outline-variant dark:bg-dark-surface-container dark:focus-within:bg-dark-surface-container-high dark:focus-within:ring-dark-secondary-container"
        >
          <button
            type="submit"
            aria-label="Lancer la recherche"
            className="mr-2.5 flex shrink-0 items-center justify-center text-light-on-surface-variant hover:text-light-primary dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface"
          >
            <Search size={20} aria-hidden="true" />
          </button>
          <input
            type="search"
            value={search ? search.value : query}
            onChange={(event) =>
              search ? search.onChange(event.target.value) : setQuery(event.target.value)
            }
            aria-label={search?.ariaLabel ?? 'Rechercher une chambre, une catégorie'}
            placeholder={search?.placeholder ?? 'Rechercher une chambre, une catégorie...'}
            className="w-full border-0 bg-transparent p-0 text-body-md text-light-on-surface placeholder:text-light-on-surface-variant focus:outline-none focus:ring-0 dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant"
          />
        </form>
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
            className="hidden h-7 w-7 items-center justify-center rounded-full text-light-on-surface-variant transition-colors hover:bg-accent-orange-soft hover:text-light-on-secondary-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:hover:text-accent-orange sm:inline-flex"
          >
            <LogOut size={18} aria-hidden="true" />
          </button>
        </div>
      </div>
    </header>
  );
}
