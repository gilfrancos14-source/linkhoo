import { screen } from '@testing-library/react';

/** Utilitaire de test (optionnel) — conservé pour compatibilité locale. */
export function getByClassNames(container: HTMLElement, classNames: string): HTMLElement {
  const element = container.querySelector(`.${classNames.split(' ').join('.')}`);
  if (!element) {
    throw new Error(`Unable to find an element with class names: ${classNames}`);
  }
  return element as HTMLElement;
}

export { screen };
