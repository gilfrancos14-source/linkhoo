import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import ClientIcon, { CLIENT_ICONS } from './ClientIcon';

describe('ClientIcon — icônes lucide-react de l’espace client', () => {
  it('rend un SVG lucide plutôt qu’une ligature de police', () => {
    const { container } = render(<ClientIcon name="favorite" />);
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg?.classList.contains('lucide')).toBe(true);
  });

  it('rend la variante pleine pour une étoile ou un cœur actif', () => {
    const { container } = render(<ClientIcon name="star" filled />);
    expect(container.querySelector('svg')).toHaveAttribute('fill', 'currentColor');
  });

  it('couvre toutes les ligatures utilisées par la navigation et les notifications', () => {
    const used = [
      'home', 'luggage', 'chat_bubble', 'favorite', 'person',
      'local_taxi', 'payments', 'event_available', 'event_busy',
      'notifications', 'bed', 'calendar_month', 'star',
      'check_circle', 'cancel', 'pending',
    ];
    for (const name of used) {
      expect(CLIENT_ICONS[name], `icône manquante : ${name}`).toBeDefined();
    }
  });
});
