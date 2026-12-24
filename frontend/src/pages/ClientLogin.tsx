import { useEffect } from 'react';
import { SignIn, useAuth } from '@clerk/clerk-react';
import { motion } from 'framer-motion';
import { useNavigate, useParams } from 'react-router-dom';
import { apiMessages, setAuthTokenGetter } from '../lib/api';
import { takeMessageRoom } from '../lib/messageIntent';
import SplitAuthLayout, {
  clerkFormAppearance,
  type AuthBenefit,
} from '../components/SplitAuthLayout';
import '../styles/20-auth.css';
import '../styles/22-register.css';
import { fadeInVariants } from '../lib/animations.tsx';

const clerkKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;
const clerkConfigured = Boolean(clerkKey && clerkKey.startsWith('pk_'));

const benefits: AuthBenefit[] = [
  {
    icon: 'user',
    title: 'Retrouvez votre espace',
    text: 'Accédez à vos réservations, avis et informations personnelles en un clic.',
  },
  {
    icon: 'calendar',
    title: 'Suivez vos séjours',
    text: 'Consultez l’historique et le statut de chaque réservation en temps réel.',
  },
  {
    icon: 'star',
    title: 'Partagez votre expérience',
    text: 'Après un séjour confirmé, notez l’appartement et le gérant.',
  },
];

export default function ClientLogin() {
  const { market } = useParams<{ market: string }>();
  const currentMarket = (market ?? 'ci').toLowerCase();
  const navigate = useNavigate();
  const { isLoaded, isSignedIn, getToken } = useAuth();

  useEffect(() => {
    setAuthTokenGetter(() => getToken());
  }, [getToken]);

  // Après une connexion réussie, on honore l'intention « écrire au gérant »
  // enregistrée depuis la fiche chambre : création de la conversation puis
  // entrée directe dans la messagerie.
  // Si l'utilisateur venait de la page taxi, on le redirige vers la page taxi.
  useEffect(() => {
    if (!clerkConfigured || !isLoaded || !isSignedIn) return;

    let cancelled = false;
    const intent = takeMessageRoom();
    const taxiRedirect = sessionStorage.getItem('taxiRedirect');

    const go = async () => {
      // Si l'utilisateur venait de la page taxi, on le redirige vers la page taxi
      if (taxiRedirect) {
        if (!cancelled) {
          sessionStorage.removeItem('taxiRedirect');
          navigate(taxiRedirect, { replace: true });
        }
        return;
      }

      // Sinon, on honore l'intention « écrire au gérant »
      if (intent && intent.market.toLowerCase() === currentMarket) {
        try {
          const conversation = await apiMessages.getOrCreateConversation(intent.roomId);
          if (!cancelled) {
            navigate(`/${currentMarket}/messages/${conversation.id}`, { replace: true });
          }
          return;
        } catch {
          // Conversation impossible : on retombe sur l'espace client.
        }
      }
      if (!cancelled) navigate(`/${currentMarket}/compte`, { replace: true });
    };

    void go();
    return () => {
      cancelled = true;
    };
  }, [clerkConfigured, isLoaded, isSignedIn, currentMarket, navigate]);

  if (!clerkConfigured) {
    return (
      <div className="auth-loading">
        <div className="auth-loading__spinner" />
        <p>Clé Clerk manquante dans frontend/.env</p>
      </div>
    );
  }

  if (isLoaded && isSignedIn) {
    return (
      <div className="auth-loading" role="status">
        <div className="auth-loading__spinner" />
        <p>Ouverture de votre espace...</p>
      </div>
    );
  }

  return (
    <motion.div
      variants={fadeInVariants}
      initial="hidden"
      animate="visible"
    >
      <SplitAuthLayout
        title="Heureux de vous revoir"
        subtitle="Connectez-vous pour retrouver votre espace client, vos réservations et vos avis."
        benefits={benefits}
        formLabel="Formulaire de connexion"
      >
        <SignIn
          routing="path"
          path={`/${currentMarket}/login`}
          signUpUrl={`/${currentMarket}/inscription`}
          fallbackRedirectUrl={`/${currentMarket}/compte`}
          appearance={clerkFormAppearance}
        />
      </SplitAuthLayout>
    </motion.div>
  );
}
