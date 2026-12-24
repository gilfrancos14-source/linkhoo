import ClientIcon from '../components/client/ClientIcon';
import TaxiBookingFlow from './client-compte/TaxiBookingFlow';
import TaxiAuthGuard from '../components/TaxiAuthGuard';
import LandingTopBar from '../components/landing/LandingTopBar';
import LandingHeader from '../components/landing/LandingHeader';
import { LANDING_NAV_ITEMS } from '../hooks/useLandingNavItems';
import LandingFooter from '../components/landing/LandingFooter';
import LandingBackToTop from '../components/landing/LandingBackToTop';

const TAXI_INFO = [
  {
    icon: 'check_circle',
    title: 'Aucun logement requis',
    text: 'Réservez une course où vous le souhaitez, même sans avoir réservé de séjour sur Linkehoo.',
  },
  {
    icon: 'local_taxi',
    title: 'Chauffeurs vérifiés',
    text: 'Choisissez parmi les véhicules disponibles près de votre point de prise en charge.',
  },
  {
    icon: 'payments',
    title: 'Prix transparent',
    text: 'Un prix estimé avant confirmation, puis le montant définitif fixé à l’acceptation par le chauffeur.',
  },
  {
    icon: 'verified_user',
    title: 'Paiement et suivi sécurisés',
    text: 'Réglez par mobile money et suivez l’avancement de votre course jusqu’à l’arrivée.',
  },
] as const;

/**
 * Page autonome de réservation de taxi, accessible à tout client
 * sans réservation de logement préalable.
 * Partage intégralement le flux de la modale « Mes séjours » (mode standalone).
 */
export default function TaxiPage() {
  return (
    <div className="taxi-page-maq min-h-screen bg-light-surface-container-low font-body landing flex flex-col">
      <LandingTopBar />
      <LandingHeader
        items={LANDING_NAV_ITEMS}
        showActions={false}
        showSearch={false}
        showMenu
      />
      
      <TaxiAuthGuard>
        <div className="mx-auto max-w-6xl px-4 py-8 sm:py-12 lg:px-6 flex-1">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12 items-start">
            {/* Colonne informative */}
            <section className="flex flex-col gap-6 lg:sticky lg:top-8 min-w-0">
              <div className="flex flex-col gap-3">
                <span className="inline-flex items-center gap-2 w-fit px-3 py-1 rounded-full bg-light-secondary-container text-light-secondary font-label text-label-md">
                  <ClientIcon name="local_taxi" className="text-title-sm" />
                  Service taxi
                </span>
                <h1 className="font-headline text-headline-md text-light-primary-container">
                  Réserver un taxi
                </h1>
                <p className="text-body-md text-light-on-surface-variant break-words">
                  Déplacez-vous en toute simplicité : réservez un taxi pour un trajet
                  aéroport, une visite ou un rendez-vous, sans passer par une
                  réservation de logement.
                </p>
              </div>

              <div className="flex flex-col gap-3">
                {TAXI_INFO.map((item) => (
                  <div
                    key={item.title}
                    className="flex items-start gap-3 p-4 rounded-md bg-light-surface border border-light-surface-variant"
                  >
                    <span className="w-9 h-9 rounded-full bg-light-secondary-container text-light-secondary flex items-center justify-center shrink-0">
                      <ClientIcon name={item.icon} className="text-title-sm" />
                    </span>
                    <div className="flex flex-col gap-0.5">
                      <h2 className="font-headline text-title-sm text-light-on-surface">
                        {item.title}
                      </h2>
                      <p className="text-body-sm text-light-on-surface-variant break-words">
                        {item.text}
                      </p>
                    </div>
                  </div>
                ))}
              </div>

              <p className="text-body-sm text-light-on-surface-variant break-words">
                En réservant depuis votre espace « Mes séjours », la destination de
                votre logement est pré-remplie automatiquement. Ici, vous êtes libre
                de choisir n'importe quel trajet.
              </p>
            </section>

            {/* Formulaire de réservation */}
            <section className="w-full min-w-0">
              <TaxiBookingFlow mode="standalone" />
            </section>
          </div>
        </div>
      </TaxiAuthGuard>
      
      <LandingFooter />
      <LandingBackToTop />
    </div>
  );
}
