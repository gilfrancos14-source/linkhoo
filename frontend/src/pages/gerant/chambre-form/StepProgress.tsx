import { Check } from 'lucide-react';

export interface FormStep {
  number: number;
  title: string;
  subtitle: string;
}

export const STEPS: FormStep[] = [
  { number: 1, title: 'Identification', subtitle: 'Catégorie et localisation' },
  { number: 2, title: 'Détails', subtitle: 'Prix et conditions' },
  { number: 3, title: 'Photos', subtitle: 'Ajoutez vos photos' },
];

interface StepProgressProps {
  step: number;
  onGoTo: (step: number) => void;
}

/**
 * Barre de progression en trois étapes.
 *
 * Les étapes déjà validées redeviennent cliquables pour permettre de revenir
 * corriger une information sans perdre la saisie.
 */
export default function StepProgress({ step, onGoTo }: StepProgressProps) {
  return (
    <nav
      aria-label="Étapes de publication"
      className="rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md shadow-sm dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
    >
      <ol className="grid grid-cols-1 gap-gutter-md md:grid-cols-3">
        {STEPS.map((item, index) => {
          const done = step > item.number;
          const active = step === item.number;
          const marker = (
            <span
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full font-label text-label-lg tabular-nums ${
                done
                  ? 'border border-accent-orange/40 bg-accent-orange-soft text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-accent-orange'
                  : active
                    ? 'bg-accent-orange text-light-primary shadow-sm'
                    : 'border border-light-outline-variant bg-light-surface-container text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant'
              }`}
            >
              {done ? <Check size={18} aria-hidden="true" /> : item.number}
            </span>
          );

          const label = (
            <span className="flex min-w-0 flex-col text-left">
              <span
                className={`font-label text-label-lg ${
                  active
                    ? 'text-light-on-secondary-container dark:text-dark-secondary'
                    : done
                      ? 'text-light-primary dark:text-dark-on-surface'
                      : 'text-light-primary dark:text-dark-on-surface'
                }`}
              >
                {item.title}
              </span>
              <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {item.subtitle}
              </span>
            </span>
          );

          return (
            <li key={item.number} className="flex items-center gap-gutter-sm">
              {done ? (
                <button
                  type="button"
                  onClick={() => onGoTo(item.number)}
                  className="group flex min-w-0 items-center gap-gutter-sm rounded-lg text-left focus-visible:outline-none"
                  aria-label={`Revenir à l’étape ${item.number} : ${item.title}`}
                >
                  {marker}
                  {label}
                </button>
              ) : (
                <div
                  className="flex min-w-0 items-center gap-gutter-sm"
                  aria-current={active ? 'step' : undefined}
                >
                  {marker}
                  {label}
                </div>
              )}

              {index < STEPS.length - 1 && (
                <span
                  aria-hidden="true"
                  className={`hidden h-0.5 flex-1 rounded-full md:block ${
                    done
                      ? 'bg-accent-orange'
                      : 'bg-light-outline-variant dark:bg-dark-outline-variant'
                  }`}
                />
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
