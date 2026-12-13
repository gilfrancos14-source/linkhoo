import { Link } from 'react-router-dom';
import {
  BedDouble,
  Building2,
  CheckCircle2,
  ChevronRight,
  Crown,
  Home,
  Lightbulb,
  ShieldCheck,
  Star,
} from 'lucide-react';
import type { ChambreCategoryEntry } from './useChambresData';

interface ChambresSummaryProps {
  counts: { total: number; available: number; occupied: number; popular: number };
  categoryEntries: ChambreCategoryEntry[];
  activeCategory: string;
  onSelectCategory: (id: string) => void;
  verified: boolean;
  premium: boolean;
  verificationPath: string;
  premiumPath: string;
}

const TILE_CLASSES = {
  total:
    'bg-midnight-blue-soft text-light-primary dark:bg-dark-surface-container-high dark:text-dark-primary',
  available: 'bg-success-container text-on-success-container',
  occupied:
    'bg-accent-orange-soft text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container',
  popular:
    'bg-accent-orange-soft text-accent-orange dark:bg-dark-secondary-container dark:text-accent-orange',
} as const;

export default function ChambresSummary({
  counts,
  categoryEntries,
  activeCategory,
  onSelectCategory,
  verified,
  premium,
  verificationPath,
  premiumPath,
}: ChambresSummaryProps) {
  const tiles = [
    { key: 'total', label: 'Total', value: counts.total, icon: BedDouble },
    { key: 'available', label: 'Disponibles', value: counts.available, icon: CheckCircle2 },
    { key: 'occupied', label: 'Occupées', value: counts.occupied, icon: Home },
    { key: 'popular', label: 'Populaires', value: counts.popular, icon: Star },
  ] as const;

  return (
    <aside aria-label="Résumé et statut" className="flex flex-col gap-gutter-md">
      <section className="flex flex-col gap-gutter-md rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg shadow-sm dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
        <h2 className="font-headline text-title-lg text-light-primary dark:text-dark-on-surface">
          Aperçu de vos chambres
        </h2>

        <div className="grid grid-cols-2 gap-gutter-sm">
          {tiles.map((tile) => {
            const Icon = tile.icon;
            return (
              <div
                key={tile.key}
                className="flex items-center gap-gutter-sm rounded-lg border border-light-outline-variant bg-light-surface-container-low p-3 dark:border-dark-outline-variant dark:bg-dark-surface-container"
              >
                <div
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-md ${TILE_CLASSES[tile.key]}`}
                >
                  <Icon size={18} aria-hidden="true" />
                </div>
                <div className="flex flex-col">
                  <span className="font-headline text-title-lg tabular-nums text-light-primary dark:text-dark-on-surface">
                    {tile.value}
                  </span>
                  <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {tile.label}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="flex flex-col gap-gutter-sm rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg shadow-sm dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
        <h2 className="font-headline text-title-lg text-light-primary dark:text-dark-on-surface">
          Catégories
        </h2>

        {categoryEntries.length === 0 ? (
          <p className="rounded-lg bg-light-surface-container-low px-3 py-4 text-body-sm text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant">
            Aucune catégorie pour le moment.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {categoryEntries.map((entry) => {
              const isActive = activeCategory === entry.id;
              return (
                <li key={entry.id}>
                  <button
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => onSelectCategory(isActive ? 'all' : entry.id)}
                    className={`flex w-full items-center justify-between gap-gutter-sm rounded-lg border p-3 text-left transition-colors duration-state-change ${
                      isActive
                        ? 'border-accent-orange bg-accent-orange-soft dark:bg-dark-secondary-container'
                        : 'border-light-outline-variant bg-light-surface-container-low hover:border-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-gutter-sm">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-midnight-blue-soft text-light-primary dark:bg-dark-surface-container-high dark:text-dark-primary">
                        <Building2 size={18} aria-hidden="true" />
                      </span>
                      <span className="truncate font-label text-label-md text-light-primary dark:text-dark-on-surface">
                        {entry.title}
                      </span>
                    </span>
                    <span className="font-label text-label-md tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {entry.count}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-gutter-sm rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg shadow-sm dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
        <h2 className="font-headline text-title-lg text-light-primary dark:text-dark-on-surface">
          Statut de vérification
        </h2>

        <Link
          to={verificationPath}
          className="flex items-center justify-between gap-gutter-sm rounded-lg border border-light-outline-variant bg-light-surface-container-low p-3 transition-colors duration-state-change hover:border-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container"
        >
          <span className="flex items-center gap-gutter-sm">
            <ShieldCheck
              size={20}
              className="text-light-primary dark:text-dark-primary"
              aria-hidden="true"
            />
            <span className="font-label text-label-md text-light-primary dark:text-dark-on-surface">
              Vérifié
            </span>
          </span>
          <span className="flex items-center gap-gutter-xs">
            <span
              className={`inline-flex items-center rounded-full px-2.5 py-0.5 font-label text-label-sm ${
                verified
                  ? 'bg-success-container text-on-success-container'
                  : 'bg-accent-orange-soft text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container'
              }`}
            >
              {verified ? 'Oui' : 'Non'}
            </span>
            <ChevronRight
              size={18}
              className="text-light-on-surface-variant dark:text-dark-on-surface-variant"
              aria-hidden="true"
            />
          </span>
        </Link>

        <Link
          to={premiumPath}
          className="flex items-center justify-between gap-gutter-sm rounded-lg border border-light-outline-variant bg-light-surface-container-low p-3 transition-colors duration-state-change hover:border-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container"
        >
          <span className="flex items-center gap-gutter-sm">
            <Crown size={20} className="text-accent-orange" aria-hidden="true" />
            <span className="font-label text-label-md text-light-primary dark:text-dark-on-surface">
              Premium
            </span>
          </span>
          <span className="flex items-center gap-gutter-xs">
            <span
              className={`inline-flex items-center rounded-full px-2.5 py-0.5 font-label text-label-sm ${
                premium
                  ? 'bg-midnight-blue-soft text-light-primary dark:bg-dark-surface-container-high dark:text-dark-primary'
                  : 'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant'
              }`}
            >
              {premium ? 'Actif' : 'Inactif'}
            </span>
            <ChevronRight
              size={18}
              className="text-light-on-surface-variant dark:text-dark-on-surface-variant"
              aria-hidden="true"
            />
          </span>
        </Link>
      </section>

      <section className="flex items-start gap-gutter-sm rounded-xl border border-transparent bg-light-primary p-gutter-md text-light-on-primary dark:border-dark-outline-variant dark:bg-dark-surface-container">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-orange text-light-primary">
          <Lightbulb size={20} aria-hidden="true" />
        </div>
        <div className="flex flex-col gap-1">
          <h2 className="font-headline text-title-md text-light-on-primary">Astuce</h2>
          <p className="text-pretty text-body-sm text-light-on-primary-container">
            Une chambre populaire attire plus de réservations. Mettez en avant vos meilleures
            annonces !
          </p>
        </div>
      </section>
    </aside>
  );
}
