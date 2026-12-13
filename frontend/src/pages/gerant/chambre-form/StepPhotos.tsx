import type { ChangeEvent, RefObject } from 'react';
import { ImagePlus, Images, Lightbulb, Star, Trash2 } from 'lucide-react';
import {
  MAX_PHOTOS,
  ROOM_IMAGE_LABELS,
  ROOM_IMAGE_LABEL_TEXT,
  type PhotoItem,
  type RoomImageLabel,
} from '../ajouter-chambre/form';
import { errorClass, hintClass, labelClass, requiredMark } from '../../../components/gerant/formStyles';

interface StepPhotosProps {
  photos: PhotoItem[];
  mainPhotoIndex: number;
  errors: Record<string, string>;
  photoError: string;
  fileInputRef: RefObject<HTMLInputElement | null>;
  onPickFiles: () => void;
  onFiles: (event: ChangeEvent<HTMLInputElement>) => void;
  onRemove: (index: number) => void;
  onMakeMain: (index: number) => void;
  onLabelChange: (index: number, label: RoomImageLabel | undefined) => void;
}

const TILE_CLASS =
  'relative min-h-[190px] overflow-hidden rounded-xl border border-light-outline-variant bg-light-surface-container-low dark:border-dark-outline-variant dark:bg-dark-surface-container';

/** Étape 3 — sélection, étiquetage et photo principale. */
export default function StepPhotos({
  photos,
  mainPhotoIndex,
  errors,
  photoError,
  fileInputRef,
  onPickFiles,
  onFiles,
  onRemove,
  onMakeMain,
  onLabelChange,
}: StepPhotosProps) {
  const canAdd = photos.length < MAX_PHOTOS;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
        <span className={labelClass}>
          Photos <span className={requiredMark}>*</span>
        </span>
        <span className="inline-flex items-center rounded-full bg-light-surface-container px-2.5 py-0.5 font-mono text-label-sm tabular-nums text-light-primary dark:bg-dark-surface-container dark:text-dark-on-surface">
          {photos.length} / {MAX_PHOTOS}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2 lg:grid-cols-3">
        {canAdd && (
          <button
            type="button"
            onClick={onPickFiles}
            className="flex min-h-[190px] cursor-pointer flex-col items-center justify-center gap-gutter-xs rounded-xl border-2 border-dashed border-light-outline-variant bg-light-surface-container-low p-gutter-md text-center transition-colors duration-state-change hover:border-accent-orange hover:bg-accent-orange-soft/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container dark:hover:bg-dark-secondary-container/30"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent-orange-soft text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-accent-orange">
              <ImagePlus size={24} aria-hidden="true" />
            </span>
            <span className="font-label text-label-lg text-light-primary dark:text-dark-on-surface">
              {photos.length === 0 ? 'Ajouter des photos' : 'Ajouter une photo'}
            </span>
            <span className={hintClass}>JPG, PNG ou WebP · Max 2 Mo</span>
          </button>
        )}

        {photos.map((photo, index) => {
          const isMain = index === mainPhotoIndex;
          return (
            <div key={`${photo.preview}-${index}`} className={TILE_CLASS}>
              <img
                src={photo.preview}
                alt={`Photo ${index + 1}`}
                className="h-full min-h-[190px] w-full object-cover"
              />

              {isMain && (
                <span className="absolute left-2.5 top-2.5 inline-flex items-center gap-1 rounded-full bg-success-container px-2.5 py-0.5 font-label text-label-sm text-on-success-container shadow-sm">
                  <span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true" />
                  Principale
                </span>
              )}

              <div className="absolute right-2.5 top-2.5 flex gap-1.5">
                {!isMain && (
                  <button
                    type="button"
                    title="Définir comme principale"
                    aria-label={`Définir la photo ${index + 1} comme principale`}
                    onClick={() => onMakeMain(index)}
                    className="grid h-8 w-8 place-items-center rounded-lg bg-light-surface-container-lowest/95 text-light-on-surface shadow-sm transition-colors hover:text-accent-orange dark:bg-dark-surface-container/95 dark:text-dark-on-surface"
                  >
                    <Star size={15} aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  title="Supprimer"
                  aria-label={`Supprimer la photo ${index + 1}`}
                  onClick={() => onRemove(index)}
                  className="grid h-8 w-8 place-items-center rounded-lg bg-light-surface-container-lowest/95 text-light-on-surface shadow-sm transition-colors hover:text-light-error dark:bg-dark-surface-container/95 dark:text-dark-on-surface"
                >
                  <Trash2 size={15} aria-hidden="true" />
                </button>
              </div>

              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/65 to-transparent p-2.5">
                <select
                  aria-label={`Type de pièce pour la photo ${index + 1}`}
                  value={photo.label ?? ''}
                  onChange={(event) =>
                    onLabelChange(
                      index,
                      ROOM_IMAGE_LABELS.find((value) => value === event.target.value),
                    )
                  }
                  className="w-full rounded-lg border border-white/30 bg-light-surface-container-lowest/95 px-2.5 py-1.5 text-body-sm text-light-on-surface focus:border-accent-orange focus:outline-none dark:bg-dark-surface-container/95 dark:text-dark-on-surface"
                >
                  <option value="">Type de pièce…</option>
                  {ROOM_IMAGE_LABELS.map((value) => (
                    <option key={value} value={value}>
                      {ROOM_IMAGE_LABEL_TEXT[value]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          );
        })}
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={onFiles}
      />

      {(errors.photos || photoError) && (
        <p className={errorClass} role="alert">
          {errors.photos || photoError}
        </p>
      )}

      <div className="flex flex-col gap-gutter-sm rounded-xl border border-accent-orange/25 bg-accent-orange-soft p-gutter-md dark:border-dark-outline-variant dark:bg-dark-secondary-container sm:flex-row sm:items-center">
        <div className="flex items-start gap-gutter-sm">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-light-surface-container-lowest text-light-on-secondary-container dark:bg-dark-surface-container dark:text-accent-orange">
            <Lightbulb size={18} aria-hidden="true" />
          </span>
          <div className="flex flex-col gap-0.5">
            <span className="font-label text-label-md text-light-on-secondary-container dark:text-dark-on-secondary-container">
              Privilégiez des photos lumineuses en format paysage
            </span>
            <p className="text-pretty text-body-sm text-light-on-secondary-container/90 dark:text-dark-on-secondary-container/90">
              Montrez le lit, la salle d’eau et la vue pour rassurer les voyageurs.
            </p>
          </div>
        </div>
        <span className="hidden shrink-0 items-center gap-1.5 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest px-3.5 py-2 font-label text-label-sm text-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface sm:inline-flex">
          <Images size={16} aria-hidden="true" />
          {MAX_PHOTOS} photos max
        </span>
      </div>
    </>
  );
}
