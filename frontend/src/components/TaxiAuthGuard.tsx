import { useEffect, useState } from 'react';
import { useAuth } from '@clerk/clerk-react';
import { useNavigate, useLocation } from 'react-router-dom';
import { LoadingScreen } from './LoadingComponents/LoadingSpinner';

/**
 * Garde d'authentification spécifique pour la page taxi.
 * Redirige vers la page de connexion/inscription si l'utilisateur n'est pas connecté.
 * Après connexion, redirige automatiquement vers la page taxi.
 */
export default function TaxiAuthGuard({ children }: { children: React.ReactNode }) {
  const { isLoaded, isSignedIn } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [redirecting, setRedirecting] = useState(false);

  // URL de la page taxi (peut être /taxi ou /:market/taxi)
  const currentPath = location.pathname;

  useEffect(() => {
    if (!isLoaded) return;

    if (!isSignedIn) {
      // Stocke l'URL actuelle pour le retour après connexion
      sessionStorage.setItem('taxiRedirect', currentPath);
      
      // Redirige vers la page de connexion
      const market = currentPath.split('/')[1] || 'ci';
      navigate(`/${market}/login`, { replace: true });
    }
  }, [isLoaded, isSignedIn, navigate, currentPath]);

  // Gestion du retour après connexion
  useEffect(() => {
    if (!isLoaded || !isSignedIn || redirecting) return;

    const taxiRedirect = sessionStorage.getItem('taxiRedirect');
    if (taxiRedirect && taxiRedirect !== currentPath) {
      setRedirecting(true);
      // Nettoie le stockage et redirige vers la page taxi
      sessionStorage.removeItem('taxiRedirect');
      navigate(taxiRedirect, { replace: true });
    }
  }, [isLoaded, isSignedIn, currentPath, navigate, redirecting]);

  // Si on est en train de rediriger, on affiche un écran de chargement
  if (redirecting) {
    return <LoadingScreen message="Redirection..." submessage="Vous allez être redirigé vers la page taxi" />;
  }

  // Si l'authentification est en cours, on affiche un écran de chargement
  if (!isLoaded) {
    return <LoadingScreen message="Vérification de l'authentification..." submessage="Veuillez patienter" />;
  }

  // Si l'utilisateur n'est pas connecté, on ne rend rien (la redirection a déjà eu lieu)
  if (!isSignedIn) {
    return null;
  }

  // Si tout est bon, on rend les enfants
  return <>{children}</>;
}