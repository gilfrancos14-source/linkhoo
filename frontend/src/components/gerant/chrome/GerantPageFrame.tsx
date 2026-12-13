import { useState, type ReactNode } from 'react';
import { useGerantTheme } from '../../../hooks/useGerantTheme';
import GerantAppSidebar from './GerantAppSidebar';
import GerantAppTopbar, { type GerantTopbarSearch } from './GerantAppTopbar';
import '../../../styles/gerant-dashboard.css';

interface GerantPageFrameProps {
  gerantPath: string;
  displayName: string;
  initials: string;
  avatarUrl?: string | null;
  isVerified?: boolean;
  children: ReactNode;
  topbarSearch?: GerantTopbarSearch;
}

/**
 * Coquille commune aux pages gérant refondues (dashboard, chambres, …).
 *
 * Elle fournit le fond, le thème clair/sombre, la sidebar et la topbar de la
 * maquette, et laisse chaque page composer son propre `<main>`. Le reset scopé
 * `.gerant-dashboard` est importé ici pour que toutes les pages en héritent.
 */
export default function GerantPageFrame({
  gerantPath,
  displayName,
  initials,
  avatarUrl,
  isVerified,
  children,
  topbarSearch,
}: GerantPageFrameProps) {
  const { isDark } = useGerantTheme();
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className={isDark ? 'dark' : ''}>
      <div className="gerant-dashboard flex min-h-screen bg-light-surface font-body text-light-on-surface antialiased transition-colors duration-state-change dark:bg-dark-surface dark:text-dark-on-surface">
        <GerantAppSidebar
          gerantPath={gerantPath}
          open={mobileOpen}
          onClose={() => setMobileOpen(false)}
        />

        <div className="flex min-w-0 flex-1 flex-col">
          <GerantAppTopbar
            gerantPath={gerantPath}
            displayName={displayName}
            initials={initials}
            avatarUrl={avatarUrl}
            isVerified={isVerified}
            onOpenSidebar={() => setMobileOpen(true)}
            search={topbarSearch}
          />

          <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-gutter-lg p-gutter-md sm:p-gutter-lg">
            {children}
          </main>
        </div>
      </div>
    </div>
  );
}
