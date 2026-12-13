import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BedDouble, Plus, RotateCcw, Search, SlidersHorizontal, X } from 'lucide-react';
import { useGerantChrome } from '../../../hooks/useGerantChrome';
import { useHomePath } from '../../../hooks/useHomePath';
import { useMarket } from '../../../contexts/MarketContext';
import GerantPageFrame from '../../../components/gerant/chrome/GerantPageFrame';
import ChambreCard from './ChambreCard';
import ChambresSummary from './ChambresSummary';
import {
  useChambresData,
  type RoomSortKey,
  type RoomStatusFilter,
} from './useChambresData';

const SELECT_CLASSES =
  'w-full rounded-lg border border-light-outline-variant bg-light-surface-container-low px-3 py-2 text-body-md text-light-on-surface transition-colors focus:border-accent-orange focus:outline-none focus:ring-2 focus:ring-accent-orange-soft dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:focus:ring-dark-secondary-container';

export default function ChambresPage() {
  const homePath = useHomePath();
  const { market } = useMarket();
  const chrome = useGerantChrome();
  const [searchParams] = useSearchParams();

  const gerantPath = `${homePath}/gerant`;
  const chambresPath = `${gerantPath}/chambres`;

  const [search, setSearch] = useState(() => searchParams.get('q') ?? '');
  const [categoryFilter, setCategoryFilter] = useState(
    () => searchParams.get('category') ?? 'all',
  );
  const [statusFilter, setStatusFilter] = useState<RoomStatusFilter>('all');
  const [sort, setSort] = useState<RoomSortKey>('recent');
  const [popularOnly, setPopularOnly] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  // Le dashboard et la topbar naviguent vers /chambres?q=… ou ?category=… :
  // on répercute ces paramètres dans les filtres quand l'URL change.
  useEffect(() => {
    const query = searchParams.get('q');
    const category = searchParams.get('category');
    if (query !== null) setSearch(query);
    if (category) setCategoryFilter(category);
  }, [searchParams]);

  const data = useChambresData(chrome.gerant?.market ?? market, {
    search,
    category: categoryFilter,
    status: statusFilter,
    sort,
    popularOnly,
  });

  const resetFilters = () => {
    setSearch('');
    setCategoryFilter('all');
    setStatusFilter('all');
    setPopularOnly(false);
    setSort('recent');
  };

  const hasActiveFilters =
    search.trim() !== '' ||
    categoryFilter !== 'all' ||
    statusFilter !== 'all' ||
    popularOnly;

  const resultLabel = `${data.filtered.length} chambre${
    data.filtered.length > 1 ? 's' : ''
  } trouvée${data.filtered.length > 1 ? 's' : ''}`;

  return (
    <GerantPageFrame
      gerantPath={gerantPath}
      displayName={chrome.displayName}
      initials={chrome.initials}
      isVerified={chrome.gerant?.is_verified}
    >
      <section className="flex flex-col justify-between gap-gutter-md sm:flex-row sm:items-center">
        <div className="flex flex-col gap-1">
          <h1 className="text-balance font-headline text-display-lg-mobile text-light-primary dark:text-dark-on-surface sm:text-headline-lg">
            Mes chambres
          </h1>
          <p className="text-pretty text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Gérez toutes vos chambres et suivez leur disponibilité.
          </p>
        </div>

        <Link
          to={`${chambresPath}/ajouter`}
          className="inline-flex shrink-0 items-center justify-center gap-gutter-sm self-start rounded-lg bg-accent-orange px-5 py-2.5 font-label text-label-lg text-light-primary shadow-sm transition-colors duration-state-change hover:bg-light-secondary hover:text-light-on-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-orange sm:self-auto"
        >
          <Plus size={20} aria-hidden="true" />
          <span>Ajouter une chambre</span>
        </Link>
      </section>

      {(data.error || data.actionError) && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-gutter-sm rounded-xl border border-light-error-container bg-light-error-container px-4 py-3 text-body-sm text-light-on-error-container dark:border-dark-error-container dark:bg-dark-error-container dark:text-dark-on-error-container"
        >
          <span>{data.error || data.actionError}</span>
          {data.error && (
            <button
              type="button"
              onClick={data.reload}
              className="inline-flex items-center gap-1 font-label text-label-md underline"
            >
              <RotateCcw size={15} aria-hidden="true" /> Réessayer
            </button>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 items-start gap-gutter-lg xl:grid-cols-12">
        <div className="flex flex-col gap-gutter-md xl:col-span-8">
          <section
            aria-label="Filtres de recherche"
            className="rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md shadow-sm dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
          >
            <div className="grid grid-cols-1 items-end gap-gutter-sm sm:grid-cols-2 lg:grid-cols-12">
              <div className="flex flex-col gap-1 sm:col-span-2 lg:col-span-4">
                <label
                  htmlFor="filter-room-search"
                  className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                >
                  Recherche
                </label>
                <div className="flex items-center rounded-lg border border-light-outline-variant bg-light-surface-container-low px-3 py-2 transition-colors focus-within:border-accent-orange focus-within:ring-2 focus-within:ring-accent-orange-soft dark:border-dark-outline-variant dark:bg-dark-surface-container dark:focus-within:ring-dark-secondary-container">
                  <Search
                    size={18}
                    className="mr-2 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant"
                    aria-hidden="true"
                  />
                  <input
                    id="filter-room-search"
                    type="search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Rechercher une chambre..."
                    className="w-full border-0 bg-transparent p-0 text-body-md text-light-on-surface placeholder:text-light-on-surface-variant focus:outline-none focus:ring-0 dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant"
                  />
                  {search && (
                    <button
                      type="button"
                      aria-label="Effacer la recherche"
                      onClick={() => setSearch('')}
                      className="ml-1 shrink-0 text-light-on-surface-variant hover:text-light-primary dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface"
                    >
                      <X size={16} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-col gap-1 lg:col-span-4">
                <label
                  htmlFor="filter-category"
                  className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                >
                  Catégorie
                </label>
                <select
                  id="filter-category"
                  value={categoryFilter}
                  onChange={(event) => setCategoryFilter(event.target.value)}
                  className={SELECT_CLASSES}
                >
                  <option value="all">Toutes les catégories</option>
                  {data.categoryOptions.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.title}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col gap-1 lg:col-span-3">
                <label
                  htmlFor="filter-status"
                  className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                >
                  Statut
                </label>
                <select
                  id="filter-status"
                  value={statusFilter}
                  onChange={(event) => setStatusFilter(event.target.value as RoomStatusFilter)}
                  className={SELECT_CLASSES}
                >
                  <option value="all">Tous les statuts</option>
                  <option value="available">Disponible</option>
                  <option value="occupied">Occupée</option>
                </select>
              </div>

              <div className="flex justify-end sm:col-span-2 lg:col-span-1">
                <button
                  type="button"
                  aria-label="Filtres avancés"
                  aria-expanded={advancedOpen}
                  aria-controls="chambres-advanced-filters"
                  onClick={() => setAdvancedOpen((value) => !value)}
                  className={`inline-flex h-10 w-full items-center justify-center gap-gutter-xs rounded-lg border bg-midnight-blue-soft text-light-primary transition-colors duration-state-change hover:border-accent-orange dark:bg-dark-surface-container-high dark:text-dark-on-surface lg:w-10 ${
                    advancedOpen
                      ? 'border-accent-orange'
                      : 'border-light-outline-variant dark:border-dark-outline-variant'
                  }`}
                >
                  <SlidersHorizontal size={18} aria-hidden="true" />
                  <span className="font-label text-label-md lg:hidden">Filtres</span>
                </button>
              </div>
            </div>

            {advancedOpen && (
              <div
                id="chambres-advanced-filters"
                className="mt-gutter-sm flex flex-wrap items-center justify-between gap-gutter-sm border-t border-light-outline-variant pt-gutter-sm dark:border-dark-outline-variant"
              >
                <label className="inline-flex items-center gap-2 text-body-md text-light-on-surface dark:text-dark-on-surface">
                  <input
                    type="checkbox"
                    checked={popularOnly}
                    onChange={(event) => setPopularOnly(event.target.checked)}
                    className="h-4 w-4 rounded border-light-outline-variant text-accent-orange focus:ring-accent-orange"
                  />
                  Uniquement les chambres populaires
                </label>
                <button
                  type="button"
                  onClick={resetFilters}
                  disabled={!hasActiveFilters}
                  className="inline-flex items-center gap-1 rounded-lg border border-light-outline-variant px-3 py-1.5 font-label text-label-md text-light-primary transition-colors hover:border-accent-orange disabled:opacity-50 dark:border-dark-outline-variant dark:text-dark-on-surface"
                >
                  <RotateCcw size={15} aria-hidden="true" /> Réinitialiser
                </button>
              </div>
            )}
          </section>

          <div className="flex flex-wrap items-center justify-between gap-gutter-sm px-1">
            <p className="font-label text-label-md tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {data.loading ? 'Chargement de vos chambres…' : resultLabel}
            </p>
            <div className="flex items-center gap-gutter-sm">
              <label
                htmlFor="sort-rooms"
                className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
              >
                Trier par :
              </label>
              <select
                id="sort-rooms"
                value={sort}
                onChange={(event) => setSort(event.target.value as RoomSortKey)}
                className="rounded-lg border border-light-outline-variant bg-light-surface-container-lowest px-3 py-1.5 text-body-sm text-light-primary focus:border-accent-orange focus:outline-none focus:ring-2 focus:ring-accent-orange-soft dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface"
              >
                <option value="recent">Plus récent</option>
                <option value="price-asc">Prix croissant</option>
                <option value="price-desc">Prix décroissant</option>
              </select>
            </div>
          </div>

          {!data.loading && data.filtered.length === 0 && (
            <div className="flex flex-col items-center gap-gutter-sm rounded-xl border border-light-outline-variant bg-light-surface-container-lowest px-4 py-10 text-center shadow-sm dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-midnight-blue-soft text-light-primary dark:bg-dark-surface-container-high dark:text-dark-primary">
                <BedDouble size={24} aria-hidden="true" />
              </span>
              <p className="font-label text-label-lg text-light-primary dark:text-dark-on-surface">
                {data.rooms.length === 0
                  ? 'Aucune chambre pour le moment'
                  : 'Aucune chambre ne correspond à vos filtres'}
              </p>
              <p className="max-w-sm text-pretty text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {data.rooms.length === 0
                  ? 'Ajoutez votre première chambre pour la voir apparaître ici.'
                  : 'Modifiez votre recherche ou réinitialisez les filtres.'}
              </p>
              {data.rooms.length === 0 ? (
                <Link
                  to={`${chambresPath}/ajouter`}
                  className="mt-1 inline-flex items-center gap-1 rounded-lg bg-accent-orange px-4 py-2 font-label text-label-md text-light-primary transition-colors hover:bg-light-secondary hover:text-light-on-primary"
                >
                  <Plus size={16} aria-hidden="true" /> Ajouter une chambre
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="mt-1 inline-flex items-center gap-1 rounded-lg border border-light-outline-variant px-4 py-2 font-label text-label-md text-light-primary transition-colors hover:border-accent-orange dark:border-dark-outline-variant dark:text-dark-on-surface"
                >
                  <RotateCcw size={15} aria-hidden="true" /> Réinitialiser les filtres
                </button>
              )}
            </div>
          )}

          <section
            aria-label="Liste des chambres"
            className="grid grid-cols-1 items-stretch gap-gutter-md md:grid-cols-2"
          >
            {data.filtered.map((room, index) => (
              <ChambreCard
                key={room.id}
                room={room}
                index={index}
                categoryLabel={data.categoryTitle(room.category)}
                editPath={`${chambresPath}/${room.id}/modifier`}
                busy={data.busyId === room.id}
                onToggleAvailability={() => void data.toggleAvailability(room)}
                onTogglePopular={() => void data.togglePopular(room)}
              />
            ))}
          </section>
        </div>

        <div className="xl:col-span-4">
          <ChambresSummary
            counts={data.counts}
            categoryEntries={data.categoryEntries}
            activeCategory={categoryFilter}
            onSelectCategory={setCategoryFilter}
            verified={Boolean(chrome.gerant?.is_verified)}
            premium={Boolean(chrome.gerant?.is_premium)}
            verificationPath={`${gerantPath}/verification`}
            premiumPath={`${gerantPath}/premium`}
          />
        </div>
      </div>
    </GerantPageFrame>
  );
}
