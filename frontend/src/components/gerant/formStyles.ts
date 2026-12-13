/** Classes partagées par les formulaires de l'espace gérant. */

export const labelClass =
  'font-label text-label-md text-light-primary dark:text-dark-on-surface';

export const requiredMark =
  'text-light-on-secondary-container dark:text-accent-orange';

export const hintClass =
  'text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant';

export const errorClass = 'text-body-sm text-light-error dark:text-dark-error';

export const inputClass =
  'w-full rounded-lg border border-light-outline-variant bg-light-surface-container-low px-3.5 py-2.5 text-body-md text-light-on-surface transition-colors placeholder:text-light-on-surface-variant focus:border-accent-orange focus:bg-light-surface-container-lowest focus:outline-none focus:ring-2 focus:ring-accent-orange-soft dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus:bg-dark-surface-container-high dark:focus:ring-dark-secondary-container';

export const inputErrorClass =
  'border-light-error focus:border-light-error focus:ring-light-error-container dark:border-dark-error dark:focus:ring-dark-error-container';

export const selectClass = inputClass;

export const cardClass =
  'flex flex-col gap-gutter-lg rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md shadow-sm dark:border-dark-outline-variant dark:bg-dark-surface-container-low sm:p-gutter-lg';

export const primaryButtonClass =
  'inline-flex items-center justify-center gap-gutter-xs rounded-lg bg-accent-orange px-6 py-3 font-label text-label-lg text-light-primary shadow-sm transition-colors duration-state-change hover:bg-light-secondary hover:text-light-on-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-orange disabled:cursor-not-allowed disabled:opacity-60';

export const secondaryButtonClass =
  'inline-flex items-center justify-center gap-gutter-xs rounded-lg border border-light-outline-variant bg-light-surface-container px-4 py-2.5 font-label text-label-md text-light-primary transition-colors duration-state-change hover:border-accent-orange hover:text-light-on-secondary-container dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:text-accent-orange';
