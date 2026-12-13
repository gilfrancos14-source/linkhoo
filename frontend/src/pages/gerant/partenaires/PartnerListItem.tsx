import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { BedDouble, HousePlus, Mail, MoreVertical, Phone, Trash2 } from 'lucide-react';
import type { Partner } from '../../../lib/api';

interface PartnerListItemProps {
  partner: Partner;
  roomCount: number;
  chambresPath: string;
  onDelete: (id: string) => void;
  deleting?: boolean;
}

function initialsOf(partner: Partner): string {
  const initials = `${partner.prenom?.charAt(0) ?? ''}${partner.nom.charAt(0) ?? ''}`;
  return initials.toUpperCase() || 'P';
}

/** Carte d'un contact privé : identité, coordonnées et actions. */
export default function PartnerListItem({
  partner,
  roomCount,
  chambresPath,
  onDelete,
  deleting = false,
}: PartnerListItemProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const fullName = `${partner.nom}${partner.prenom ? ` ${partner.prenom}` : ''}`;
  const roomLabel = `${roomCount} chambre${roomCount > 1 ? 's' : ''}`;

  useEffect(() => {
    if (!menuOpen) return;

    const closeOnOutsideClick = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };

    document.addEventListener('mousedown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [menuOpen]);

  return (
    <li className="flex flex-col justify-between gap-gutter-md rounded-xl border border-light-outline-variant bg-light-surface-container-low p-gutter-md transition-colors duration-state-change hover:border-accent-orange/60 dark:border-dark-outline-variant dark:bg-dark-surface-container sm:flex-row sm:items-center">
      <div className="flex min-w-0 items-start gap-gutter-sm sm:items-center">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-light-primary font-headline text-title-md text-light-on-primary dark:bg-accent-orange dark:text-light-primary">
          {initialsOf(partner)}
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-gutter-xs">
            <span className="font-headline text-title-md text-light-primary dark:text-dark-on-surface">
              {fullName}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-accent-orange-soft px-2 py-0.5 font-label text-label-sm text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container">
              <BedDouble size={13} aria-hidden="true" />
              {roomLabel}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-gutter-md gap-y-0.5 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            <a
              href={`tel:${partner.phone}`}
              className="inline-flex items-center gap-1 font-mono tabular-nums hover:text-light-on-secondary-container dark:hover:text-accent-orange"
            >
              <Phone size={15} aria-hidden="true" />
              {partner.phone}
            </a>
            {partner.email && (
              <a
                href={`mailto:${partner.email}`}
                className="inline-flex min-w-0 items-center gap-1 hover:text-light-on-secondary-container dark:hover:text-accent-orange"
              >
                <Mail size={15} className="shrink-0" aria-hidden="true" />
                <span className="truncate">{partner.email}</span>
              </a>
            )}
          </div>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-gutter-xs">
        <Link
          to={`${chambresPath}/ajouter`}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest px-3 py-2 font-label text-label-sm text-light-primary transition-colors duration-state-change hover:border-accent-orange hover:text-light-on-secondary-container dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:hover:text-accent-orange"
        >
          <HousePlus size={16} aria-hidden="true" />
          Publier
        </Link>

        <div ref={menuRef} className="relative">
          <button
            type="button"
            aria-label={`Options du contact ${fullName}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((value) => !value)}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface-variant transition-colors duration-state-change hover:border-accent-orange hover:text-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface"
          >
            <MoreVertical size={18} aria-hidden="true" />
          </button>

          {menuOpen && (
            <div
              role="menu"
              className="absolute right-0 top-full z-10 mt-1 w-48 overflow-hidden rounded-lg border border-light-outline-variant bg-light-surface-container-lowest py-1 shadow-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
            >
              <button
                type="button"
                role="menuitem"
                disabled={deleting}
                onClick={() => {
                  setMenuOpen(false);
                  onDelete(partner.id);
                }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left font-label text-label-md text-light-error transition-colors hover:bg-light-error-container disabled:cursor-not-allowed disabled:opacity-60 dark:text-dark-error dark:hover:bg-dark-error-container"
              >
                <Trash2 size={16} aria-hidden="true" />
                Supprimer le contact
              </button>
            </div>
          )}
        </div>
      </div>
    </li>
  );
}
