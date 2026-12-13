import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { Lock, Loader2, Plus, RotateCcw, Search, SearchX, UserRound } from 'lucide-react';
import { useHomePath } from '../../../hooks/useHomePath';
import { useGerantChrome } from '../../../hooks/useGerantChrome';
import GerantPageFrame from '../../../components/gerant/chrome/GerantPageFrame';
import { primaryButtonClass } from '../../../components/gerant/formStyles';
import { apiPartners, type Partner } from '../../../lib/api';
import { fetchMyRooms, type Room } from '../../../data/rooms';
import PartnerForm, { type NewPartnerValues } from './PartnerForm';
import PartnerListItem from './PartnerListItem';
import PartenairesSummary from './PartenairesSummary';

/**
 * Contacts privés du gérant principal.
 *
 * Un partenaire n'a pas de compte : c'est le propriétaire réel d'un logement
 * publié par le principal. Son numéro n'est visible que dans cet espace.
 */
export default function PartenairesPage() {
  const homePath = useHomePath();
  const chrome = useGerantChrome();
  const gerantPath = `${homePath}/gerant`;
  const chambresPath = `${gerantPath}/chambres`;

  const formRef = useRef<HTMLFormElement>(null);
  const nomInputRef = useRef<HTMLInputElement>(null);

  const [partners, setPartners] = useState<Partner[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setError('');
    apiPartners
      .list()
      .then(setPartners)
      .catch(() => setError('Impossible de charger vos partenaires.'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!chrome.gerant?.is_principal) return;
    load();
    // Les logements liés servent aux compteurs et au nombre de chambres
    // rattachées à chaque contact.
    fetchMyRooms().then(setRooms).catch(() => {});
  }, [chrome.gerant?.is_principal, load]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    const sorted = [...partners].sort((a, b) =>
      (b.created_at ?? '').localeCompare(a.created_at ?? ''),
    );
    if (!query) return sorted;
    return sorted.filter((partner) =>
      [partner.nom, partner.prenom, partner.phone, partner.email].some((value) =>
        value?.toLowerCase().includes(query),
      ),
    );
  }, [partners, search]);

  const linkedRooms = rooms.filter((room) => Boolean(room.partnerId));
  const roomsFor = (id: string) => linkedRooms.filter((room) => room.partnerId === id).length;

  if (chrome.gerant && !chrome.gerant.is_principal) {
    return <Navigate to={gerantPath} replace />;
  }

  const focusForm = () => {
    nomInputRef.current?.focus();
    formRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  };

  const handleCreate = async (values: NewPartnerValues): Promise<boolean> => {
    try {
      const created = await apiPartners.create({
        nom: values.nom,
        prenom: values.prenom || undefined,
        phone: values.phone,
        email: values.email || undefined,
      });
      setPartners((current) => [created, ...current]);
      return true;
    } catch {
      return false;
    }
  };

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await apiPartners.delete(id);
      setPartners((current) => current.filter((partner) => partner.id !== id));
    } catch {
      setError('Impossible de supprimer ce contact.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <GerantPageFrame
      gerantPath={gerantPath}
      displayName={chrome.displayName}
      initials={chrome.initials}
      isVerified={chrome.gerant?.is_verified}
      topbarSearch={{
        placeholder: 'Rechercher un partenaire, un numéro...',
        ariaLabel: 'Rechercher un partenaire, un numéro',
        value: search,
        onChange: setSearch,
      }}
    >
      <section className="flex flex-col justify-between gap-gutter-md sm:flex-row sm:items-center">
        <div className="flex flex-col gap-1">
          <h1 className="text-balance font-headline text-display-lg-mobile text-light-primary dark:text-dark-on-surface sm:text-headline-lg">
            Mes partenaires
          </h1>
          <p className="text-pretty text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Enregistrez les propriétaires des logements que vous publiez. Leur numéro reste
            privé.
          </p>
        </div>
        <button
          type="button"
          onClick={focusForm}
          className={`${primaryButtonClass} w-fit shrink-0`}
        >
          <Plus size={19} aria-hidden="true" />
          Ajouter un partenaire
        </button>
      </section>

      <div className="flex items-start gap-gutter-sm rounded-xl border border-accent-orange/25 bg-accent-orange-soft p-gutter-md dark:border-dark-outline-variant dark:bg-dark-secondary-container">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-light-surface-container-lowest text-light-on-secondary-container dark:bg-dark-surface-container dark:text-accent-orange">
          <Lock size={19} aria-hidden="true" />
        </div>
        <div className="flex flex-col gap-0.5">
          <span className="font-label text-label-md text-light-on-secondary-container dark:text-dark-on-secondary-container">
            Coordonnées strictement privées
          </span>
          <p className="text-pretty text-body-sm text-light-on-secondary-container/90 dark:text-dark-on-secondary-container/90">
            Ces contacts ne sont pas des comptes utilisateurs : ils ne peuvent pas se connecter
            et leur numéro n’apparaît ni sur l’annonce ni dans la messagerie.
          </p>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-gutter-sm rounded-xl border border-light-error-container bg-light-error-container px-4 py-3 text-body-sm text-light-on-error-container dark:border-dark-error-container dark:bg-dark-error-container dark:text-dark-on-error-container"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={load}
            className="inline-flex items-center gap-1 font-label text-label-md underline"
          >
            <RotateCcw size={15} aria-hidden="true" /> Réessayer
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 items-start gap-gutter-lg xl:grid-cols-12">
        <div className="flex flex-col gap-gutter-md xl:col-span-8">
          <PartenairesSummary
            partnersCount={partners.length}
            linkedRoomsCount={linkedRooms.length}
            loading={loading}
          />

          <section
            aria-label="Contacts enregistrés"
            className="flex flex-col gap-gutter-md rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md shadow-sm dark:border-dark-outline-variant dark:bg-dark-surface-container-low sm:p-gutter-lg"
          >
            <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
              <div className="flex items-center gap-gutter-xs">
                <h2 className="font-headline text-title-lg text-light-primary dark:text-dark-on-surface">
                  Contacts enregistrés
                </h2>
                <span className="inline-flex items-center rounded-full bg-light-surface-container px-2.5 py-0.5 font-mono text-label-sm tabular-nums text-light-primary dark:bg-dark-surface-container dark:text-dark-on-surface">
                  {filtered.length} contact{filtered.length > 1 ? 's' : ''}
                </span>
              </div>
              <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Triés par date d’ajout
              </span>
            </div>

            <div className="flex items-center gap-2 rounded-lg border border-light-outline-variant bg-light-surface-container-low px-3.5 transition-colors focus-within:border-accent-orange focus-within:bg-light-surface-container-lowest focus-within:ring-2 focus-within:ring-accent-orange-soft dark:border-dark-outline-variant dark:bg-dark-surface-container dark:focus-within:bg-dark-surface-container-high dark:focus-within:ring-dark-secondary-container">
              <Search
                size={18}
                className="shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant"
                aria-hidden="true"
              />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                aria-label="Rechercher un partenaire ou un numéro"
                placeholder="Rechercher un partenaire, un numéro..."
                className="w-full min-w-0 bg-transparent py-2.5 text-body-md text-light-on-surface placeholder:text-light-on-surface-variant focus:outline-none dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant"
              />
            </div>

            {loading && (
              <p
                aria-live="polite"
                className="inline-flex items-center gap-2 py-6 text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
              >
                <Loader2 size={18} className="animate-spin" aria-hidden="true" />
                Chargement de vos partenaires…
              </p>
            )}

            {!loading && !error && filtered.length === 0 && (
              <div className="flex flex-col items-center justify-center gap-gutter-xs rounded-xl border border-dashed border-light-outline-variant bg-light-surface-container-low px-gutter-md py-10 text-center dark:border-dark-outline-variant dark:bg-dark-surface-container">
                <div className="mb-1 flex h-11 w-11 items-center justify-center rounded-full border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant">
                  {search ? (
                    <SearchX size={22} aria-hidden="true" />
                  ) : (
                    <UserRound size={22} aria-hidden="true" />
                  )}
                </div>
                <span className="font-headline text-title-md text-light-primary dark:text-dark-on-surface">
                  {search ? 'Aucun contact trouvé' : 'Aucun partenaire'}
                </span>
                <p className="max-w-sm text-pretty text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {search
                    ? 'Essayez un autre nom ou ajoutez un nouveau partenaire à droite.'
                    : 'Ajoutez un contact pour publier une chambre pour son compte.'}
                </p>
              </div>
            )}

            {!loading && filtered.length > 0 && (
              <ul className="flex flex-col gap-gutter-sm">
                {filtered.map((partner) => (
                  <PartnerListItem
                    key={partner.id}
                    partner={partner}
                    roomCount={roomsFor(partner.id)}
                    chambresPath={chambresPath}
                    onDelete={(id) => void handleDelete(id)}
                    deleting={deletingId === partner.id}
                  />
                ))}
              </ul>
            )}
          </section>
        </div>

        <PartnerForm formRef={formRef} nomInputRef={nomInputRef} onCreate={handleCreate} />
      </div>
    </GerantPageFrame>
  );
}
