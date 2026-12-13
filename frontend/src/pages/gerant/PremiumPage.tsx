import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '@clerk/clerk-react';
import { ArrowRight, BadgeCheck, Calendar, Check, Crown, Eye, Headset, Sparkles, Star, TrendingUp } from 'lucide-react';
import { useMarket } from '../../contexts/MarketContext';
import { useHomePath } from '../../hooks/useHomePath';
import { useGerantChrome } from '../../hooks/useGerantChrome';
import GerantPageFrame from '../../components/gerant/chrome/GerantPageFrame';
import { apiPremium, type PremiumPlanId } from '../../lib/api';
import { isPremiumActive } from '../../lib/premium';
import { redirectTo } from '../../lib/navigation';

const PERKS = [
  "Vos annonces apparaissent en priorité dans les résultats",
  'Mise en avant sur la page d’accueil',
  'Badge Premium sur vos annonces',
  'Tableau de bord avec statistiques détaillées',
  'Support prioritaire',
  "Jusqu'à 3x plus de visibilité",
];

const PLANS: Array<{
  id: PremiumPlanId;
  name: string;
  description: string;
  price: string;
  period: string;
  oldPrice?: string;
  save?: string;
  popular?: boolean;
  extraPerk?: string;
}> = [
  { id: 'monthly', name: 'Mensuel', description: 'Idéal pour tester et booster rapidement vos annonces.', price: '15 000', period: 'FCFA / mois' },
  { id: 'quarterly', name: 'Trimestriel', description: 'Le meilleur équilibre entre économies et performance.', price: '40 000', period: 'FCFA / 3 mois', oldPrice: '45 000 FCFA', save: '-11%', popular: true },
  { id: 'yearly', name: 'Annuel', description: 'Maximisez vos résultats et économisez sur le long terme.', price: '150 000', period: 'FCFA / an', oldPrice: '180 000 FCFA', save: '-17%', extraPerk: '1 mois offert' },
];

export default function PremiumPage() {
  const { market } = useMarket();
  const homePath = useHomePath();
  const { userId } = useAuth();
  const chrome = useGerantChrome();
  const gerantPath = `${homePath}/gerant`;

  const [processing, setProcessing] = useState<PremiumPlanId | null>(null);
  const [error, setError] = useState('');

  const isActive = isPremiumActive(chrome.gerant);
  const displayName = chrome.displayName || 'Gérant';

  const handlePremium = async (plan: PremiumPlanId) => {
    if (!userId || !chrome.gerant) return;
    setProcessing(plan);
    setError('');
    try {
      const { checkout_url } = await apiPremium.initiate(market, plan);
      if (!checkout_url) throw new Error('URL de paiement indisponible');
      redirectTo(checkout_url);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Erreur lors de l'initiation du paiement";
      setError(message);
      setProcessing(null);
    }
  };

  return (
    <GerantPageFrame gerantPath={gerantPath} displayName={displayName} initials={chrome.initials} isVerified={chrome.gerant?.is_verified}>
      <div className="flex flex-col gap-1">
        <h1 className="font-headline text-display-lg-mobile text-light-primary dark:text-dark-on-surface sm:text-headline-lg">
          Abonnez-vous au <span className="text-accent-orange">Premium</span>
        </h1>
        <p className="text-body-md font-label text-light-on-surface dark:text-dark-on-surface">Boostez la visibilité de vos chambres et attirez plus de voyageurs</p>
        <p className="mt-2 max-w-[640px] text-pretty text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Le plan Premium vous permet de mettre en avant vos annonces, d’apparaître en premier sur la plateforme et d’accéder à des outils puissants pour augmenter vos réservations.</p>
      </div>

      {error && <p role="alert" className="rounded-xl border border-light-error-container bg-light-error-container px-4 py-3 text-body-sm text-light-on-error-container dark:border-dark-error-container dark:bg-dark-error-container dark:text-dark-on-error-container">{error}</p>}

      <div className="grid grid-cols-1 items-start gap-gutter-lg xl:grid-cols-12">
        <div className="flex flex-col gap-gutter-lg xl:col-span-8">
          <section aria-label="Avantages Premium" className="overflow-hidden rounded-xl border border-dark-outline-variant bg-light-primary text-light-on-primary dark:bg-dark-surface-container-low">
            <div className="grid grid-cols-1 md:grid-cols-12">
              <div className="flex flex-col gap-gutter-md p-gutter-md sm:p-gutter-lg md:col-span-7">
                <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-accent-orange/40 bg-accent-orange-soft/10 px-2.5 py-1 font-label text-label-sm text-accent-orange">
                  <Crown size={14} aria-hidden="true" />
                  <span>OFFRE PREMIUM</span>
                </span>
                <div>
                  <h2 className="font-headline text-headline-md text-light-on-primary">Votre hébergement mérite d’être vu !</h2>
                  <p className="mt-2 text-body-md text-light-on-primary/90">Rejoignez les gérants Premium et multipliez vos réservations.</p>
                </div>
                <div className="grid grid-cols-1 gap-gutter-sm pt-2 sm:grid-cols-3">
                  <div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-lg bg-accent-orange/20 text-accent-orange"><Eye size={18} /></span><div><p className="font-headline text-title-md">+3x</p><p className="text-label-sm text-light-on-primary/75">plus de visibilité</p></div></div>
                  <div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-lg bg-accent-orange text-light-primary"><Calendar size={18} /></span><div><p className="font-headline text-title-md">+60%</p><p className="text-label-sm text-light-on-primary/75">de réservations</p></div></div>
                  <div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-lg bg-accent-orange/20 text-accent-orange"><BadgeCheck size={18} /></span><div><p className="font-headline text-title-md">Badge</p><p className="text-label-sm text-light-on-primary/75">qui inspire confiance</p></div></div>
                </div>
              </div>
              <div className="relative min-h-[220px] bg-dark-surface-container md:col-span-5">
                <img src="https://images.unsplash.com/photo-1631049307264-da0ec9d70304?auto=format&fit=crop&w=900&q=70" alt="Chambre d'hôtel lumineuse" className="absolute inset-0 h-full w-full object-cover opacity-90" loading="lazy" onError={(e) => { e.currentTarget.src = '/images/pexels-artbovich-6782567.webp'; }} />
                <div className="absolute inset-0 bg-gradient-to-t from-light-primary/70 via-light-primary/20 to-transparent md:bg-gradient-to-r" />
              </div>
            </div>
          </section>

          <section id="offres" aria-label="Nos offres Premium" className="flex flex-col gap-gutter-md">
            <div>
              <div className="flex items-center gap-2">
                <Crown size={20} className="text-accent-orange" aria-hidden="true" />
                <h2 className="font-headline text-title-lg text-light-primary dark:text-dark-on-surface">Nos offres Premium</h2>
              </div>
              <p className="mt-1 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Choisissez la formule qui correspond le mieux à vos besoins.</p>
            </div>

            <div className="grid grid-cols-1 items-stretch gap-gutter-md md:grid-cols-3">
              {PLANS.map((plan) => (
                <article key={plan.id} className={`relative flex flex-col gap-gutter-md rounded-xl border p-gutter-md ${plan.popular ? 'border-accent-orange bg-accent-orange-soft/30 shadow-md dark:bg-dark-secondary-container/20' : 'border-light-outline-variant bg-light-surface-container-lowest shadow-xs dark:border-dark-outline-variant dark:bg-dark-surface-container-low'}`}>
                  {plan.popular && <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-accent-orange px-3 py-1 font-label text-label-sm text-light-primary shadow-sm">Le plus populaire</span>}
                  <div className="flex items-center gap-2">
                    <span className={`grid h-9 w-9 place-items-center rounded-lg ${plan.popular ? 'bg-accent-orange-soft text-accent-orange dark:bg-dark-secondary-container' : 'bg-light-surface-container text-light-primary dark:bg-dark-surface-container-high dark:text-dark-primary'}`}><Calendar size={18} /></span>
                    <h3 className="font-headline text-title-md text-light-primary dark:text-dark-on-surface">{plan.name}</h3>
                  </div>
                  <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{plan.description}</p>
                  <div>
                    <div className="flex items-end gap-1.5">
                      <span className="font-headline text-headline-md text-light-primary dark:text-dark-on-surface">{plan.price}</span>
                      <span className="pb-1 font-label text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{plan.period}</span>
                    </div>
                    {plan.oldPrice && <div className="mt-1 flex items-center gap-2"><span className="text-body-sm text-light-on-surface-variant line-through dark:text-dark-on-surface-variant">{plan.oldPrice}</span>{plan.save && <span className="font-label text-label-sm text-success">{plan.save}</span>}</div>}
                  </div>
                  <button type="button" onClick={() => handlePremium(plan.id)} disabled={processing !== null || !chrome.gerant} className={`inline-flex w-full items-center justify-center rounded-lg px-4 py-2.5 font-label text-label-md transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${plan.popular ? 'bg-accent-orange text-light-primary shadow-sm hover:bg-light-secondary hover:text-light-on-primary' : 'border border-light-outline-variant bg-light-surface-container-low text-light-primary hover:border-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface'}`}>
                    {processing === plan.id ? 'Redirection...' : 'Choisir cette formule'}
                  </button>
                  <ul className="flex flex-col gap-2 border-t border-light-outline-variant pt-gutter-sm dark:border-dark-outline-variant">
                    {PERKS.map((perk) => (
                      <li key={perk} className="flex items-start gap-2 text-body-sm text-light-on-surface dark:text-dark-on-surface"><Check size={16} className="mt-0.5 shrink-0 text-success" aria-hidden="true" /><span>{perk}</span></li>
                    ))}
                    {plan.extraPerk && <li className="flex items-start gap-2 text-body-sm text-light-on-surface dark:text-dark-on-surface"><Check size={16} className="mt-0.5 shrink-0 text-success" aria-hidden="true" /><span>{plan.extraPerk}</span></li>}
                  </ul>
                </article>
              ))}
            </div>
          </section>

          <section aria-label="Investir dans votre visibilité" className="flex flex-col justify-between gap-gutter-md rounded-xl border border-accent-orange/30 bg-accent-orange-soft/70 p-gutter-md dark:bg-dark-secondary-container/40 sm:flex-row sm:items-center">
            <div className="flex items-start gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-accent-orange/15 text-accent-orange"><TrendingUp size={20} /></span>
              <div>
                <h2 className="font-headline text-title-md text-light-on-secondary-container dark:text-dark-on-secondary-container">Investissez aujourd’hui dans plus de réservations demain !</h2>
                <p className="mt-1 text-body-sm text-light-on-secondary-container/80 dark:text-dark-on-surface-variant">Le Premium, c’est un petit coût aujourd’hui, mais un grand impact sur vos revenus.</p>
              </div>
            </div>
            <a href="#offres" className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-accent-orange px-5 py-2.5 font-label text-label-md text-light-primary shadow-sm transition-colors hover:bg-light-secondary hover:text-light-on-primary">Choisir une formule <ArrowRight size={16} aria-hidden="true" /></a>
          </section>
        </div>

        <aside className="flex flex-col gap-gutter-md xl:col-span-4">
          <section aria-label="Pourquoi passer au Premium" className="overflow-hidden rounded-xl border border-light-outline-variant bg-light-surface-container-lowest shadow-xs dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
            <div className="bg-light-primary px-gutter-md py-gutter-md text-light-on-primary dark:bg-dark-surface-container-high">
              <div className="flex items-center gap-2">
                <Crown size={20} className="text-accent-orange" aria-hidden="true" />
                <h2 className="font-headline text-title-md">Pourquoi passer au Premium ?</h2>
              </div>
              <p className="mt-1 text-body-sm text-light-on-primary/75">Plus de visibilité. Plus de confiance. Plus de réservations.</p>
            </div>
            <ul className="flex flex-col gap-3 p-gutter-md">
              {[
                ['Vos annonces en tête des résultats', 'Apparaissez avant les annonces gratuites.'],
                ['Mise en avant sur la page d’accueil', "Profitez d'une visibilité maximale."],
                ['Badge Premium de confiance', 'Rassurez les voyageurs instantanément.'],
                ['Statistiques de performance', 'Suivez vues, clics et réservations.'],
              ].map(([title, desc]) => (
                <li key={title} className="flex items-start gap-3">
                  <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent-orange-soft text-accent-orange dark:bg-dark-secondary-container"><Star size={14} /></span>
                  <div><p className="font-label text-body-sm text-light-primary dark:text-dark-on-surface">{title}</p><p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{desc}</p></div>
                </li>
              ))}
            </ul>
            <div className="border-t border-light-outline-variant px-gutter-md py-3 dark:border-dark-outline-variant">
              <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Actuellement : <span className="font-label text-light-primary dark:text-dark-on-surface">Plan {isActive ? 'Premium' : 'Gratuit'}</span></p>
            </div>
          </section>

          <section aria-label="Mon abonnement" className="rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md shadow-xs dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
            <div className="flex items-center gap-2">
              <Sparkles size={20} className="text-accent-orange" aria-hidden="true" />
              <h2 className="font-headline text-title-md text-light-primary dark:text-dark-on-surface">Mon abonnement</h2>
            </div>
            <p className="mt-2 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{isActive ? 'Votre abonnement Premium est actif. Merci pour votre confiance.' : "Vous n'avez pas encore d'abonnement Premium actif."}</p>
            {!isActive && <a href="#offres" className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-accent-orange px-4 py-2.5 font-label text-label-md text-light-primary shadow-sm transition-colors hover:bg-light-secondary hover:text-light-on-primary">Découvrir les offres <ArrowRight size={16} aria-hidden="true" /></a>}
          </section>

          <section aria-label="Besoin d'aide" className="flex flex-col gap-gutter-sm rounded-xl border border-light-outline-variant bg-midnight-blue-soft/60 p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container">
            <div className="flex items-center gap-2"><Headset size={20} className="text-light-primary dark:text-dark-primary" aria-hidden="true" /><h2 className="font-headline text-title-md text-light-primary dark:text-dark-on-surface">Besoin d'aide ?</h2></div>
            <p className="text-pretty text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Une question sur les offres Premium ? Notre équipe peut vous aider.</p>
            <Link to={`${gerantPath}/messages/boite-reception`} className="inline-flex w-full items-center justify-center rounded-lg border border-light-outline-variant bg-light-surface-container-lowest px-4 py-2 font-label text-label-md text-light-primary transition-colors hover:border-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface">Contacter le support</Link>
          </section>
        </aside>
      </div>
    </GerantPageFrame>
  );
}
