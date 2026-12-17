import { useEffect, type FormEvent } from 'react';
import type { ReviewFormState } from './types';

/**
 * Modale « Évaluer votre séjour » (maquette linkehoo_mes_s_jours).
 *
 * Deux vues dans la même fenêtre :
 *   1. le formulaire — note du gérant, note de la chambre, commentaire ;
 *   2. la confirmation — récapitulatif + bouton « Terminer ».
 * La bascule est pilotée par le parent (`submitted`), qui garde la modale
 * ouverte jusqu'à ce que l'utilisateur clique sur « Terminer ».
 */

function StarRating({
  value,
  label,
  onChange,
}: {
  value: number;
  label: string;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex items-center gap-1.5 pt-1" role="radiogroup" aria-label={label}>
      {[1, 2, 3, 4, 5].map((n) => {
        const active = n <= value;
        return (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={n === value}
            aria-label={`${n} étoile${n > 1 ? 's' : ''}`}
            onClick={() => onChange(n)}
            className={`p-1 rounded-full transition-transform hover:scale-110 ${active ? 'text-light-secondary' : 'text-light-outline-variant'}`}
          >
            <span
              className="material-symbols-outlined text-headline-sm"
              style={{ fontVariationSettings: active ? "'FILL' 1" : "'FILL' 0" }}
              aria-hidden="true"
            >
              star
            </span>
          </button>
        );
      })}
    </div>
  );
}

export default function ReviewForm({
  form,
  error,
  submitting,
  submitted = false,
  onChange,
  onClose,
  onSubmit,
}: {
  form: ReviewFormState;
  error: string;
  submitting: boolean;
  submitted?: boolean;
  onChange: (patch: Partial<ReviewFormState>) => void;
  onClose: () => void;
  onSubmit: (e: FormEvent) => void;
}) {
  // Échap pour fermer (identique à la maquette).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const commentaire = form.commentaire.trim();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="review-form-title"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      className="fixed inset-0 z-50 bg-light-primary/60 flex items-start sm:items-center justify-center p-4 overflow-y-auto"
    >
      <div className="w-full max-w-lg rounded-lg bg-light-surface-container-lowest border border-light-surface-variant shadow-xl my-auto">
        {/* En-tête */}
        <div className="flex items-center justify-between px-gutter-md sm:px-gutter-lg py-4 border-b border-light-surface-variant bg-light-surface rounded-t-lg">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-full bg-light-secondary-container text-light-secondary flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-title-lg" style={{ fontVariationSettings: "'FILL' 1" }} aria-hidden="true">star</span>
            </span>
            <div>
              <h2 id="review-form-title" className="font-headline text-title-lg text-light-primary-container">Évaluer votre séjour</h2>
              <p className="text-body-sm text-light-on-surface-variant">{form.roomTitle}</p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Fermer la fenêtre"
            onClick={onClose}
            className="w-9 h-9 rounded-full flex items-center justify-center text-light-on-surface-variant hover:bg-light-surface-container-low transition-colors duration-state-change"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">close</span>
          </button>
        </div>

        {submitted ? (
          /* ---------- Vue confirmation ---------- */
          <div className="p-gutter-md sm:p-gutter-lg flex flex-col items-center text-center gap-4">
            <span className="w-14 h-14 rounded-full bg-light-success-container text-light-on-success-container flex items-center justify-center">
              <span className="material-symbols-outlined text-headline-md" aria-hidden="true">check_circle</span>
            </span>
            <div className="flex flex-col gap-1">
              <h3 className="font-headline text-title-lg text-light-primary-container">Merci pour votre avis</h3>
              <p className="text-body-sm text-light-on-surface-variant text-pretty">
                Votre évaluation aide la communauté Linkehoo et le gérant de l'établissement.
              </p>
            </div>
            <div className="w-full rounded-md bg-light-surface p-4 border border-light-surface-variant text-left flex flex-col gap-2 text-body-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="text-light-on-surface-variant">Note du gérant</span>
                <span className="font-label text-label-md text-light-secondary tabular-nums">{form.noteGerant} / 5 ★</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-light-on-surface-variant">Note de la chambre</span>
                <span className="font-label text-label-md text-light-secondary tabular-nums">{form.noteAppartement} / 5 ★</span>
              </div>
              {commentaire && (
                <div className="flex flex-col gap-1 pt-2 border-t border-light-surface-variant">
                  <span className="text-light-on-surface-variant">Commentaire</span>
                  <p className="font-body text-body-sm text-light-on-surface text-pretty">{commentaire}</p>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="px-6 py-2.5 rounded-full bg-light-primary-container text-light-on-primary font-label text-label-lg hover:opacity-95 transition-colors duration-state-change"
            >
              Terminer
            </button>
          </div>
        ) : (
          /* ---------- Formulaire ---------- */
          <form onSubmit={onSubmit} className="p-gutter-md sm:p-gutter-lg flex flex-col gap-5">
            {/* Note du gérant */}
            <div className="p-3.5 rounded-md bg-light-surface border border-light-surface-variant flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-label text-label-lg text-light-primary-container">Note du gérant</span>
                <span className="font-label text-label-md text-light-secondary tabular-nums">{form.noteGerant} / 5</span>
              </div>
              <p className="text-body-sm text-light-on-surface-variant">Accueil, réactivité et disponibilité</p>
              <StarRating value={form.noteGerant} label="Note du gérant" onChange={(v) => onChange({ noteGerant: v })} />
            </div>

            {/* Note de la chambre */}
            <div className="p-3.5 rounded-md bg-light-surface border border-light-surface-variant flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-label text-label-lg text-light-primary-container">Note de la chambre</span>
                <span className="font-label text-label-md text-light-secondary tabular-nums">{form.noteAppartement} / 5</span>
              </div>
              <p className="text-body-sm text-light-on-surface-variant">Propreté, confort et équipements</p>
              <StarRating value={form.noteAppartement} label="Note de la chambre" onChange={(v) => onChange({ noteAppartement: v })} />
            </div>

            {/* Commentaire facultatif */}
            <label className="flex flex-col gap-1.5">
              <span className="font-label text-label-md text-light-on-surface-variant">Votre commentaire (facultatif)</span>
              <textarea
                id="review-comment"
                rows={3}
                maxLength={2000}
                placeholder="Partagez votre expérience avec le gérant et sur la chambre..."
                value={form.commentaire}
                onChange={(e) => onChange({ commentaire: e.target.value })}
                className="w-full rounded-md bg-light-surface border border-light-surface-variant p-3 text-body-sm text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary-container focus:ring-0"
              />
            </label>

            {error && <p className="text-body-sm text-light-error font-medium" role="alert">{error}</p>}

            <div className="flex items-center justify-end gap-3 pt-1">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="px-5 py-2.5 rounded-full border border-light-outline-variant bg-light-surface-container-lowest text-light-primary-container font-label text-label-md hover:bg-light-surface-container-low transition-colors duration-state-change disabled:opacity-60"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-full bg-light-secondary text-light-on-secondary font-label text-label-lg hover:opacity-95 transition-colors duration-state-change disabled:opacity-60"
              >
                <span className="material-symbols-outlined text-title-sm" aria-hidden="true">send</span>
                <span>{submitting ? 'Envoi…' : "Publier l'avis"}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
