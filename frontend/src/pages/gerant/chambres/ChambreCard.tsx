import { Link } from 'react-router-dom';
import { Bath, BedDouble, MapPin, Pencil, Star } from 'lucide-react';
import { priceWithCurrency } from '../../../lib/roomDisplay';
import type { Room } from '../../../data/rooms';

const GRADIENTS = [
  'from-sky-300 to-amber-200',
  'from-amber-200 to-orange-400',
  'from-emerald-400 to-sky-300',
  'from-stone-300 to-orange-300',
  'from-slate-400 to-sky-700',
  'from-sky-400 to-amber-100',
];

function locationOf(room: Room): string {
  return [room.quartier, room.ville].filter(Boolean).join(', ') || room.pays || room.market;
}

function roomsLabel(count: number): string {
  return `${count} chambre${count > 1 ? 's' : ''}`;
}

function bathsLabel(count: number): string {
  return `${count} salle${count > 1 ? 's' : ''} d’eau`;
}

function priceParts(room: Room): { amount: string; unit: string } {
  const amount = priceWithCurrency(room.priceNum, room.priceUnit);
  const raw = room.priceUnit?.trim() ?? '';
  const unit = raw ? (raw.startsWith('/') ? raw : `/ ${raw}`) : '';
  return { amount, unit };
}

interface ChambreCardProps {
  room: Room;
  index: number;
  categoryLabel: string;
  editPath: string;
  busy: boolean;
  onToggleAvailability: () => void;
  onTogglePopular: () => void;
}

export default function ChambreCard({
  room,
  index,
  categoryLabel,
  editPath,
  busy,
  onToggleAvailability,
  onTogglePopular,
}: ChambreCardProps) {
  const { amount, unit } = priceParts(room);

  return (
    <article className="flex flex-col justify-between overflow-hidden rounded-xl border border-light-outline-variant bg-light-surface-container-lowest shadow-sm transition-colors duration-state-change hover:border-accent-orange hover:shadow-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
      <div>
        <div className="relative">
          {room.img ? (
            <img
              src={room.img}
              alt={room.alt || room.title}
              className="h-48 w-full object-cover"
              loading="lazy"
            />
          ) : (
            <div
              className={`h-48 w-full bg-gradient-to-br ${GRADIENTS[index % GRADIENTS.length]}`}
              aria-hidden="true"
            />
          )}

          <span
            role="status"
            className={`absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-label text-label-sm shadow-sm ${
              room.disponible
                ? 'bg-success-container text-on-success-container'
                : 'bg-accent-orange-soft text-light-on-secondary-container'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                room.disponible ? 'bg-success' : 'bg-accent-orange'
              }`}
              aria-hidden="true"
            />
            {room.disponible ? 'Disponible' : 'Occupée'}
          </span>
        </div>

        <div className="flex flex-col gap-gutter-sm p-gutter-md">
          <span className="inline-flex w-fit items-center rounded-full bg-accent-orange-soft px-2.5 py-0.5 font-label text-label-sm text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container">
            {categoryLabel}
          </span>

          <div className="flex flex-col gap-0.5">
            <h2 className="text-balance font-headline text-title-lg text-light-primary dark:text-dark-on-surface">
              {room.title}
            </h2>
            <p className="flex items-center gap-1 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              <MapPin size={15} className="shrink-0 text-accent-orange" aria-hidden="true" />
              <span className="truncate">{locationOf(room)}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-gutter-md pt-1 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            <span className="inline-flex items-center gap-1">
              <BedDouble
                size={16}
                className="text-light-primary dark:text-dark-primary"
                aria-hidden="true"
              />
              {roomsLabel(room.chambres)}
            </span>
            <span className="inline-flex items-center gap-1">
              <Bath
                size={16}
                className="text-light-primary dark:text-dark-primary"
                aria-hidden="true"
              />
              {bathsLabel(room.douches)}
            </span>
          </div>

          <p className="pt-1 font-headline text-title-lg tabular-nums text-light-on-secondary-container dark:text-accent-orange">
            {amount}
            {unit && (
              <span className="ml-1 font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {unit}
              </span>
            )}
          </p>
        </div>
      </div>

      <footer className="flex items-center justify-between gap-gutter-sm border-t border-light-outline-variant bg-light-surface-container-low px-gutter-md py-3 dark:border-dark-outline-variant dark:bg-dark-surface-container">
        <button
          type="button"
          role="switch"
          aria-checked={room.disponible}
          aria-label={
            room.disponible ? `Désactiver ${room.title}` : `Activer ${room.title}`
          }
          disabled={busy}
          onClick={onToggleAvailability}
          className="inline-flex items-center gap-gutter-xs rounded-lg border border-light-outline-variant bg-light-surface-container-lowest px-2.5 py-1.5 text-label-sm text-light-primary transition-colors duration-state-change hover:border-accent-orange disabled:opacity-60 dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface"
        >
          <span
            className={`relative inline-flex h-4 w-7 items-center rounded-full px-0.5 transition-colors ${
              room.disponible
                ? 'bg-light-primary dark:bg-accent-orange'
                : 'bg-light-outline-variant dark:bg-dark-outline-variant'
            }`}
            aria-hidden="true"
          >
            <span
              className={`h-3 w-3 rounded-full transition-transform ${
                room.disponible
                  ? 'translate-x-3 bg-light-on-primary dark:bg-light-primary'
                  : 'translate-x-0 bg-light-surface-container-lowest dark:bg-dark-on-surface'
              }`}
            />
          </span>
          <span>{room.disponible ? 'Désactiver' : 'Activer'}</span>
        </button>

        <div className="flex items-center gap-gutter-xs">
          <button
            type="button"
            aria-pressed={Boolean(room.isPopular)}
            disabled={busy}
            onClick={onTogglePopular}
            className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 font-label text-label-sm transition-colors duration-state-change disabled:opacity-60 ${
              room.isPopular
                ? 'bg-accent-orange text-light-primary'
                : 'bg-midnight-blue-soft text-light-primary hover:bg-accent-orange hover:text-light-primary dark:bg-dark-surface-container-high dark:text-dark-primary'
            }`}
          >
            <Star
              size={16}
              className={room.isPopular ? '' : 'text-accent-orange'}
              fill={room.isPopular ? 'currentColor' : 'none'}
              aria-hidden="true"
            />
            <span>Populaire</span>
          </button>

          <Link
            to={editPath}
            aria-label={`Modifier ${room.title}`}
            title="Modifier l’annonce"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-primary transition-colors duration-state-change hover:border-accent-orange hover:text-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface"
          >
            <Pencil size={16} aria-hidden="true" />
          </Link>
        </div>
      </footer>
    </article>
  );
}
