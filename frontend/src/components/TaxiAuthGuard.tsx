import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@clerk/clerk-react';
import { useNavigate, useLocation } from 'react-router-dom';
import { apiClients, ApiError } from '../lib/api';
import { marketSlugFromPath } from '../contexts/MarketContext';
import { LoadingScreen } from './LoadingComponents/LoadingSpinner';

/**
 * Chemin de login pour un pathname donné : on extrait le segment de marché
 * si présent (ex. /ci/taxi → /ci/login), sinon on retombe sur le marché par
 * défaut (ci) → /ci/login. Le chemin racine (/taxi, /contact, …) n'a pas de
 * segment de marché ; sans ce calcul, la navigation partait vers /taxi/login
 * (aucune route) et atterriait sur le landing.
 */
function loginHrefFor(pathname: string): string {
  const slug = marketSlugFromPath(pathname);
  return `/${slug ?? 'ci'}/login`;
}

/**
 * Garde d'authentification spécifique pour la page taxi.
 * Redirige vers la page de connexion/inscription si l'utilisateur n'est pas
 * connecté, ou s'il n'a pas de compte client (profil `/client/profile`).
 * Après connexion/inscription, redirige automatiquement vers la page taxi.
 */
export default function TaxiAuthGuard({ children }: { children: React.ReactNode }) {
  const { isLoaded, isSignedIn } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [redirecting, setRedirecting] = useState(false);
  const [profilePending, setProfilePending] = useState(false);
  const profileCheckedRef = useRef(false);

  // URL de la page taxi (peut être /taxi ou /:market/taxi)
  const currentPath = location.pathname;

  // Redirection si non connecté
  useEffect(() => {
    if (!isLoaded) return;

    if (!isSignedIn) {
      // Stocke l'URL actuelle pour le retour après connexion
      sessionStorage.setItem('taxiRedirect', currentPath);

      // Redirige vers la page de connexion
      navigate(loginHrefFor(currentPath), { replace: true });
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

  // Vérification du profil client : la page taxi exige un compte client.
  useEffect(() => {
    if (!isLoaded || !isSignedIn || profileCheckedRef.current) return;
    profileCheckedRef.current = true;
    setProfilePending(true);
    let alive = true;
    apiClients
      .getMe()
      .then(() => {
        if (alive) setProfilePending(false);
      })
      .catch((err: unknown) => {
        if (!alive) return;
        // Seul un 404 signifie « aucun compte client » : on redirige vers
        // la connexion/inscription. Les autres erreurs (réseau, 500) ne
        // sont pas des critères d'accès.
        const isProfileMissing =
          err instanceof ApiError && (err as ApiError).status === 404;
        if (!isProfileMissing) {
          setProfilePending(false);
          return;
        }
        // Pas de compte client : rediriger vers la page de connexion/inscription
        // en conservant l'URL taxi pour le retour après authentification.
        sessionStorage.setItem('taxiRedirect', currentPath);
        setProfilePending(false);
        navigate(loginHrefFor(currentPath), { replace: true });
      });
    return () => {
      alive = false;
    };
  }, [isLoaded, isSignedIn, currentPath, navigate]);

  // Si on est en train de rediriger, on affiche un écran de chargement
  if (redirecting) {
    return <LoadingScreen message="Redirection..." submessage="Vous allez être redirigé vers la page taxi" />;
  }

  // Vérification du profil client en cours
  if (profilePending) {
    return (
      <LoadingScreen
        message="Vérification..."
        submessage="Vérification de votre compte client..."
      />
    );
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
