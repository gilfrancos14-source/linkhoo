import { BedDouble, Lock, Users } from 'lucide-react';

interface PartenairesSummaryProps {
  partnersCount: number;
  linkedRoomsCount: number;
  loading: boolean;
}

const CARD_CLASS =
  'flex flex-col justify-between gap-gutter-sm rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md shadow-sm dark:border-dark-outline-variant dark:bg-dark-surface-container-low';

/** Les deux indicateurs de la maquette : contacts et logements rattachés. */
export default function PartenairesSummary({
  partnersCount,
  linkedRoomsCount,
  loading,
}: PartenairesSummaryProps) {
  return (
    <div className="grid grid-cols-1 items-stretch gap-gutter-md sm:grid-cols-2">
      <article className={CARD_CLASS}>
        <div className="flex items-center justify-between gap-gutter-sm">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-midnight-blue-soft text-light-primary dark:bg-dark-surface-container dark:text-dark-primary">
            <Users size={22} aria-hidden="true" />
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-midnight-blue-soft px-2.5 py-0.5 font-label text-label-sm text-light-primary dark:bg-dark-surface-container dark:text-dark-primary">
            <Lock size={14} aria-hidden="true" />
            100% privés
          </span>
        </div>
        <div className="flex flex-col">
          <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Partenaires enregistrés
          </span>
          <span className="font-headline text-display-lg leading-tight tabular-nums text-light-primary dark:text-dark-on-surface">
            {loading ? '…' : partnersCount}
          </span>
        </div>
      </article>

      <article className={CARD_CLASS}>
        <div className="flex items-center justify-between gap-gutter-sm">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent-orange-soft text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-accent-orange">
            <BedDouble size={22} aria-hidden="true" />
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-accent-orange-soft px-2.5 py-0.5 font-label text-label-sm text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container">
            Actifs
          </span>
        </div>
        <div className="flex flex-col">
          <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Logements confiés
          </span>
          <span className="font-headline text-display-lg leading-tight tabular-nums text-light-primary dark:text-dark-on-surface">
            {loading ? '…' : linkedRoomsCount}
          </span>
        </div>
      </article>
    </div>
  );
}
