import { useGerantTheme } from '../../hooks/useGerantTheme';
import GerantThemeToggle from './GerantThemeToggle';
import GerantNotifications from './GerantNotifications';
import GerantLogoutButton from '../GerantLogoutButton';

/**
 * Actions compactes pour les headers gérant (theme, notifications, déconnexion).
 * 
 * Réduit l'encombrement visuel sur mobile et desktop tout en restant accessible.
 * Utilise un menu déroulant sur mobile pour économiser l'espace.
 */
export default function GerantHeaderActions({ className = '' }: { className?: string }) {
  const { isDark } = useGerantTheme();
  const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;

  return (
    <div className={`flex items-center gap-2 ${className}`}>
      {/* Bouton theme (toujours visible) */}
      <GerantThemeToggle className="h-9 w-9 md:h-10 md:w-10" />
      
      {/* Notifications (icône badge) */}
      <GerantNotifications className="h-9 w-9 md:h-10 md:w-10" />
      
      {/* Déconnexion (icône) */}
      <GerantLogoutButton className="h-9 w-9 md:h-10 md:w-10" />
    </div>
  );
}