import { Bot, ImagePlus, LayoutGrid, MapPin, Type, Wallet } from 'lucide-react';
import { formatPrice } from '../../../lib/roomDisplay';
import type { PreviewSnapshot } from '../ajouter-chambre/form';

interface ChambrePreviewPanelProps {
  preview: PreviewSnapshot;
}

const ROW_CLASS =
  'flex items-center justify-between gap-gutter-sm border-b border-light-outline-variant py-2.5 last:border-b-0 dark:border-dark-outline-variant';
const TERM_CLASS =
  'flex items-center gap-gutter-xs text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant';
const VALUE_CLASS =
  'truncate text-right font-label text-label-md text-light-primary dark:text-dark-on-surface';

/** Colonne de droite : aperçu live de l'annonce et carte d'aide. */
export default function ChambrePreviewPanel({ preview }: ChambrePreviewPanelProps) {
  const photo =
    preview.photos[preview.mainPhotoIndex]?.preview ?? preview.photos[0]?.preview ?? '';
  const title = preview.form.title.trim() || 'Titre de la chambre';
  const location = [preview.form.quartier, preview.form.ville].filter(Boolean).join(', ');
  const price =
    preview.form.priceNum > 0
      ? `${formatPrice(preview.form.priceNum)} FCFA ${preview.form.priceUnit}`
      : '—';

  return (
    <div className="flex flex-col gap-gutter-md">
      <section className="flex flex-col gap-gutter-md rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md shadow-sm dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
        <h2 className="font-headline text-title-md text-light-primary dark:text-dark-on-surface">
          Aperçu de votre chambre
        </h2>

        {photo ? (
          <div className="relative overflow-hidden rounded-xl border border-light-outline-variant dark:border-dark-outline-variant">
            <img
              src={photo}
              alt={`Aperçu : ${title}`}
              className="h-44 w-full object-cover"
            />
            <span className="absolute left-2.5 top-2.5 inline-flex items-center gap-1 rounded-full bg-success-container px-2.5 py-0.5 font-label text-label-sm text-on-success-container shadow-sm">
              <span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true" />
              Photo principale
            </span>
          </div>
        ) : (
          <div className="relative flex flex-col items-center gap-gutter-sm rounded-xl border border-dashed border-light-outline-variant bg-light-surface-container-low p-gutter-md text-center dark:border-dark-outline-variant dark:bg-dark-surface-container">
            <span className="inline-flex items-center gap-1 self-start rounded-full bg-success-container px-2.5 py-0.5 font-label text-label-sm text-on-success-container">
              <span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true" />
              Aperçu
            </span>
            <span className="mt-1 flex h-11 w-11 items-center justify-center rounded-xl bg-accent-orange-soft text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-accent-orange">
              <ImagePlus size={22} aria-hidden="true" />
            </span>
            <div className="flex flex-col gap-1 pb-2">
              <span className="font-label text-label-lg text-light-primary dark:text-dark-on-surface">
                Votre aperçu apparaîtra ici
              </span>
              <p className="text-pretty text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Ajoutez au moins une photo pour voir votre logement tel que les voyageurs le
                verront.
              </p>
            </div>
          </div>
        )}

        <dl>
          <div className={ROW_CLASS}>
            <dt className={TERM_CLASS}>
              <LayoutGrid size={16} aria-hidden="true" />
              Catégorie
            </dt>
            <dd className={VALUE_CLASS}>{preview.categoryTitle || '—'}</dd>
          </div>
          <div className={ROW_CLASS}>
            <dt className={TERM_CLASS}>
              <Type size={16} aria-hidden="true" />
              Titre
            </dt>
            <dd className={VALUE_CLASS} title={title}>
              {title}
            </dd>
          </div>
          <div className={ROW_CLASS}>
            <dt className={TERM_CLASS}>
              <MapPin size={16} aria-hidden="true" />
              Localisation
            </dt>
            <dd className={VALUE_CLASS} title={location || undefined}>
              {location || '—'}
            </dd>
          </div>
          <div className={ROW_CLASS}>
            <dt className={TERM_CLASS}>
              <Wallet size={16} aria-hidden="true" />
              Prix
            </dt>
            <dd
              className={`text-right font-mono text-label-md tabular-nums ${
                price === '—'
                  ? 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
                  : 'text-light-on-secondary-container dark:text-accent-orange'
              }`}
            >
              {price}
            </dd>
          </div>
        </dl>
      </section>

      <section className="flex flex-col gap-gutter-sm rounded-xl border border-light-outline-variant bg-light-surface-container-low p-gutter-md shadow-sm dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
        <div className="flex items-start gap-gutter-sm">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-midnight-blue-soft text-light-primary dark:bg-dark-surface-container dark:text-dark-primary">
            <Bot size={19} aria-hidden="true" />
          </span>
          <div className="flex flex-col gap-0.5">
            <h2 className="font-headline text-title-md text-light-primary dark:text-dark-on-surface">
              Besoin d’aide ?
            </h2>
            <p className="text-pretty text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Notre assistant peut vous guider pas à pas pour votre annonce.
            </p>
          </div>
        </div>
        <button
          type="button"
          className="inline-flex w-full items-center justify-center gap-gutter-xs rounded-lg border border-light-outline-variant bg-light-surface-container-lowest px-4 py-2.5 font-label text-label-md text-light-primary transition-colors duration-state-change hover:border-accent-orange hover:text-light-on-secondary-container dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:text-accent-orange"
        >
          <Bot size={18} aria-hidden="true" />
          Ouvrir l’assistant
        </button>
      </section>
    </div>
  );
}
