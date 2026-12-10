import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@clerk/clerk-react';
import {
  AlertCircle,
  ArrowRight,
  CalendarClock,
  Car,
  CheckCircle2,
  CreditCard,
  Loader2,
  MapPin,
  Navigation,
  Phone,
  ShieldCheck,
} from 'lucide-react';
import { useMarket } from '../contexts/MarketContext';
import { apiClients, type ClientProfileData } from '../lib/api';
import { createTaxiMission, getAvailableVehicles } from '../services/taxi';
import type { TaxiVehicle } from '../services/taxi';
import { Button } from '../components/ui/button';

type Step = 'form' | 'vehicle' | 'payment';

const STEPS: { id: Step; label: string }[] = [
  { id: 'form', label: 'Trajet' },
  { id: 'vehicle', label: 'Chauffeur' },
  { id: 'payment', label: 'Paiement' },
];

const inputClass =
  'w-full rounded-2xl border border-slate-200 bg-white px-4 py-3.5 text-sm text-slate-900 shadow-sm outline-none transition placeholder:text-slate-400 focus:border-[#FF6A13] focus:ring-4 focus:ring-orange-100';

function Stepper({ current }: { current: Step }) {
  const currentIndex = STEPS.findIndex((s) => s.id === current);
  return (
    <ol className="mb-8 flex items-center gap-2 sm:gap-3">
      {STEPS.map((s, i) => {
        const done = i < currentIndex;
        const active = i === currentIndex;
        return (
          <li key={s.id} className="flex items-center gap-2 sm:gap-3">
            <span
              className={[
                'flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold transition',
                done
                  ? 'bg-[#FF6A13] text-white'
                  : active
                    ? 'bg-[#FF6A13] text-white shadow-lg shadow-orange-200'
                    : 'bg-slate-100 text-slate-400',
              ].join(' ')}
            >
              {done ? <CheckCircle2 className="h-4 w-4" /> : i + 1}
            </span>
            <span
              className={[
                'text-sm font-medium',
                active ? 'text-slate-900' : done ? 'text-[#FF6A13]' : 'text-slate-400',
              ].join(' ')}
            >
              {s.label}
            </span>
            {i < STEPS.length - 1 ? (
              <span
                className={[
                  'mx-1 hidden h-px w-8 sm:block lg:w-16',
                  done ? 'bg-[#FF6A13]' : 'bg-slate-200',
                ].join(' ')}
              />
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

function formatPrice(amount: number) {
  return amount.toLocaleString('fr-FR');
}

export default function TaxiBookingPage() {
  const { market } = useMarket();
  const slug = market.toLowerCase();
  const navigate = useNavigate();
  const { isLoaded, isSignedIn } = useAuth();

  const [client, setClient] = useState<ClientProfileData | null>(null);
  const [clientLoading, setClientLoading] = useState(false);
  const [step, setStep] = useState<Step>('form');
  const [pickup, setPickup] = useState('');
  const [destination, setDestination] = useState('');
  const [dateTime, setDateTime] = useState('');
  const [phone, setPhone] = useState('');

  const [vehicle, setVehicle] = useState<TaxiVehicle | null>(null);
  const [estimatedPrice, setEstimatedPrice] = useState<number | null>(null);
  const [payment, setPayment] = useState<
    Awaited<ReturnType<typeof createTaxiMission>>['payment']
  >(undefined);
  const [missionId, setMissionId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isLoaded && isSignedIn) {
      setClientLoading(true);
      apiClients
        .getMe()
        .then((c) => {
          setClient(c);
          setPhone((prev) => prev || c.telephone || '');
        })
        .catch(() => setClient(null))
        .finally(() => setClientLoading(false));
    }
  }, [isLoaded, isSignedIn]);

  const homePath = `/${slug}`;

  const handleSearch = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!pickup.trim() || !destination.trim() || !dateTime) {
      setError('Renseignez le point de prise en charge, la destination et la date.');
      return;
    }
    if (!client) {
      setError('Votre profil client est en cours de chargement. Réessayez dans un instant.');
      return;
    }
    setLoading(true);
    try {
      const res = await getAvailableVehicles({
        clientId: client.id,
        pickupTime: new Date(dateTime).toISOString(),
        pickupLocation: pickup.trim(),
        destinationLocation: destination.trim(),
      });
      const v = res.vehicle ?? res.vehicles?.[0] ?? null;
      if (!v) {
        setError('Aucun véhicule disponible pour ce trajet à cette heure. Essayez un autre créneau.');
        return;
      }
      setVehicle(v);
      setEstimatedPrice(res.estimatedPrice ?? null);
      setStep('vehicle');
    } catch {
      setError('Impossible de rechercher un véhicule pour ce trajet. Vérifiez votre connexion et réessayez.');
    } finally {
      setLoading(false);
    }
  };

  const handleContinueToPayment = async () => {
    if (!client || !vehicle) return;
    setLoading(true);
    setError(null);
    try {
      const res = await createTaxiMission({
        clientId: client.id,
        vehicleId: vehicle.id,
        pickupAddress: pickup.trim(),
        destinationAddress: destination.trim(),
        pickupTime: new Date(dateTime).toISOString(),
        clientPhoneNumber: (phone.trim() || client.telephone || '').trim(),
        market,
      });
      setMissionId(res.missionId);
      setEstimatedPrice(res.estimatedPrice);
      setPayment(res.payment);
      setStep('payment');
    } catch {
      setError('La création de la mission a échoué. Merci de réessayer.');
    } finally {
      setLoading(false);
    }
  };

  const handlePay = () => {
    if (!payment || payment.state !== 'checkout') return;
    window.location.href = payment.session.checkoutUrl;
  };

  /* ── Non connecté : appel à l'action ─────────────────────────────── */
  if (isLoaded && !isSignedIn) {
    return (
      <main className="min-h-[70vh] bg-gradient-to-b from-orange-50 via-white to-slate-50">
        <div className="mx-auto w-full max-w-2xl px-4 pb-20 pt-16 sm:px-6">
          <div className="rounded-3xl border border-orange-100 bg-white p-8 text-center shadow-xl shadow-orange-100/60 sm:p-12">
            <div className="mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-[#FF6A13] to-[#E04F08] text-white shadow-lg shadow-orange-200">
              <Car className="h-8 w-8" />
            </div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-[0.2em] text-[#FF6A13]">Linkehoo Taxi</p>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              Réservez votre course en quelques clics
            </h1>
            <p className="mx-auto mt-3 max-w-md text-sm leading-6 text-slate-600 sm:text-base">
              Connectez-vous pour trouver un chauffeur disponible, payer en ligne en toute sécurité et suivre votre course en temps réel.
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Button
                className="h-12 w-full rounded-xl bg-[#FF6A13] px-8 text-white hover:bg-[#E04F08] sm:w-auto"
                onClick={() => navigate(`${homePath}/login`)}
              >
                Se connecter
              </Button>
              <Button
                variant="outline"
                className="h-12 w-full rounded-xl border-slate-200 sm:w-auto"
                onClick={() => navigate(`${homePath}/inscription`)}
              >
                Créer un compte
              </Button>
            </div>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs text-slate-500">
              <span className="inline-flex items-center gap-1.5"><ShieldCheck className="h-4 w-4 text-emerald-500" /> Paiement sécurisé</span>
              <span className="inline-flex items-center gap-1.5"><MapPin className="h-4 w-4 text-[#FF6A13]" /> Suivi en temps réel</span>
            </div>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-[70vh] bg-gradient-to-b from-orange-50/70 via-white to-slate-50">
      <div className="mx-auto w-full max-w-5xl px-4 pb-16 pt-8 sm:px-6 lg:px-8">
        <nav aria-label="Fil d'Ariane" className="mb-6 flex items-center gap-2 text-sm text-slate-500">
          <a href={homePath} className="transition hover:text-[#FF6A13]">Accueil</a>
          <span aria-hidden="true" className="text-slate-300">/</span>
          <span aria-current="page" className="font-medium text-slate-700">Réserver un taxi</span>
        </nav>

        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_320px]">
          {/* Colonne principale */}
          <div>
            <header className="mb-6">
              <div className="mb-4 inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-[#FF6A13] to-[#E04F08] text-white shadow-lg shadow-orange-200">
                <Car className="h-7 w-7" />
              </div>
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#FF6A13]">Course privée</p>
              <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
                {step === 'form' && 'Où allez-vous ?'}
                {step === 'vehicle' && 'Votre chauffeur est prêt'}
                {step === 'payment' && 'Confirmez votre course'}
              </h1>
              <p className="mt-2 max-w-xl text-sm leading-6 text-slate-600 sm:text-base">
                {step === 'form' && 'Indiquez votre trajet et l’heure de prise en charge. Nous vous trouvons un chauffeur disponible.'}
                {step === 'vehicle' && 'Vérifiez les détails du véhicule puis passez au paiement sécurisé.'}
                {step === 'payment' && 'Réglez en ligne pour confirmer la réservation. Le chauffeur sera notifié.'}
              </p>
            </header>

            <Stepper current={step} />

            {/* ── Étape 1 : formulaire ── */}
            {step === 'form' && (
              <div className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xl shadow-slate-200/40 sm:p-8">
                <form onSubmit={handleSearch} className="space-y-5">
                  <div className="grid gap-5 md:grid-cols-2">
                    <div>
                      <label htmlFor="pickup" className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-700">
                        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-orange-100 text-[#FF6A13]"><MapPin className="h-3.5 w-3.5" /></span>
                        Point de prise en charge
                      </label>
                      <input
                        id="pickup"
                        className={inputClass}
                        placeholder="Ex. Aéroport, Plateau, Abidjan"
                        value={pickup}
                        onChange={(e) => setPickup(e.target.value)}
                        autoComplete="off"
                        required
                      />
                    </div>
                    <div>
                      <label htmlFor="destination" className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-700">
                        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-slate-700"><Navigation className="h-3.5 w-3.5" /></span>
                        Destination
                      </label>
                      <input
                        id="destination"
                        className={inputClass}
                        placeholder="Ex. Cocody, Abidjan"
                        value={destination}
                        onChange={(e) => setDestination(e.target.value)}
                        autoComplete="off"
                        required
                      />
                    </div>
                  </div>

                  <div className="grid gap-5 md:grid-cols-2">
                    <div>
                      <label htmlFor="dateTime" className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-700">
                        <CalendarClock className="h-4 w-4 text-[#FF6A13]" /> Date &amp; heure
                      </label>
                      <input
                        id="dateTime"
                        type="datetime-local"
                        className={inputClass}
                        value={dateTime}
                        onChange={(e) => setDateTime(e.target.value)}
                        required
                      />
                    </div>
                    <div>
                      <label htmlFor="phone" className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-700">
                        <Phone className="h-4 w-4 text-[#FF6A13]" /> Téléphone
                      </label>
                      <input
                        id="phone"
                        type="tel"
                        className={inputClass}
                        placeholder="+225 07 00 00 00 00"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        autoComplete="tel"
                      />
                    </div>
                  </div>

                  {error && (
                    <div role="alert" className="flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{error}</span>
                    </div>
                  )}

                  <div className="flex flex-col gap-3 pt-2 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-xs text-slate-500">
                      {clientLoading ? 'Chargement de votre profil…' : client ? `Connecté en tant que ${client.prenom ?? ''} ${client.nom ?? ''}`.trim() : 'Profil client requis pour réserver.'}
                    </p>
                    <button
                      type="submit"
                      disabled={loading || clientLoading}
                      className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#FF6A13] px-8 text-sm font-semibold text-white shadow-lg shadow-orange-200 transition hover:bg-[#E04F08] disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
                    >
                      {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : <Car className="h-5 w-5" />}
                      {loading ? 'Recherche…' : 'Trouver un chauffeur'}
                    </button>
                  </div>
                </form>
              </div>
            )}

            {/* ── Étape 2 : véhicule ── */}
            {step === 'vehicle' && vehicle && (
              <div className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xl shadow-slate-200/40 sm:p-8">
                <div className="flex flex-col gap-6 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex items-start gap-4">
                    <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-orange-50 text-[#FF6A13] ring-1 ring-orange-100">
                      <Car className="h-8 w-8" />
                    </div>
                    <div>
                      <p className="text-lg font-semibold text-slate-900">{vehicle.driverName}</p>
                      <p className="mt-0.5 text-sm text-slate-600">
                        {vehicle.brand} {vehicle.model} · {vehicle.year}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">
                          {vehicle.licensePlate}
                        </span>
                        <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 capitalize">
                          {vehicle.type}
                        </span>
                        {vehicle.hasAc && <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">Climatisé</span>}
                        {vehicle.hasWiFi && <span className="inline-flex items-center rounded-full bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700">Wi-Fi</span>}
                      </div>
                    </div>
                  </div>
                  <div className="rounded-2xl bg-orange-50 px-5 py-4 text-left sm:text-right">
                    <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Prix estimé</p>
                    <p className="mt-1 text-2xl font-bold text-[#FF6A13]">
                      {estimatedPrice !== null ? `${formatPrice(estimatedPrice)} XOF` : '—'}
                    </p>
                  </div>
                </div>

                <div className="mt-6 grid gap-3 rounded-2xl bg-slate-50 p-4 text-sm sm:grid-cols-2">
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wide text-slate-400">Départ</p>
                    <p className="mt-1 font-medium text-slate-800">{pickup}</p>
                  </div>
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wide text-slate-400">Destination</p>
                    <p className="mt-1 font-medium text-slate-800">{destination}</p>
                  </div>
                </div>

                {error && (
                  <div role="alert" className="mt-5 flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                <div className="mt-8 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                  <Button variant="outline" className="h-12 rounded-2xl border-slate-200 px-6" onClick={() => { setError(null); setStep('form'); }}>
                    Modifier le trajet
                  </Button>
                  <button
                    type="button"
                    className="inline-flex h-12 items-center justify-center rounded-2xl bg-[#FF6A13] px-6 text-sm font-semibold text-white transition hover:bg-[#E04F08] disabled:cursor-not-allowed disabled:opacity-60"
                    onClick={handleContinueToPayment}
                    disabled={loading}
                  >
                    {loading ? <Loader2 className="mr-2 h-5 w-5 animate-spin" /> : <ArrowRight className="mr-2 h-5 w-5" />}
                    Continuer vers le paiement
                  </button>
                </div>
              </div>
            )}

            {/* ── Étape 3 : paiement ── */}
            {step === 'payment' && (
              <div className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xl shadow-slate-200/40 sm:p-8">
                <div className="flex flex-col gap-4 rounded-2xl bg-gradient-to-r from-orange-50 to-amber-50 p-5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-4">
                    <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-white text-[#FF6A13] shadow-sm ring-1 ring-orange-100">
                      <Car className="h-6 w-6" />
                    </div>
                    <div>
                      <p className="font-semibold text-slate-900">{vehicle?.driverName ?? 'Votre chauffeur'}</p>
                      <p className="text-sm text-slate-600">
                        {vehicle ? `${vehicle.brand} ${vehicle.model} · ${vehicle.licensePlate}` : 'Véhicule confirmé'}
                      </p>
                    </div>
                  </div>
                  <div className="text-left sm:text-right">
                    <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Total à payer</p>
                    <p className="text-2xl font-bold text-[#FF6A13]">
                      {estimatedPrice !== null ? `${formatPrice(estimatedPrice)} XOF` : '—'}
                    </p>
                  </div>
                </div>

                <div className="mt-5 grid gap-3 text-sm sm:grid-cols-2">
                  <div className="rounded-xl border border-slate-100 bg-slate-50/70 px-4 py-3">
                    <p className="text-xs font-medium uppercase tracking-wide text-slate-400">Départ</p>
                    <p className="mt-1 text-slate-800">{pickup}</p>
                  </div>
                  <div className="rounded-xl border border-slate-100 bg-slate-50/70 px-4 py-3">
                    <p className="text-xs font-medium uppercase tracking-wide text-slate-400">Destination</p>
                    <p className="mt-1 text-slate-800">{destination}</p>
                  </div>
                </div>

                {missionId && (
                  <p className="mt-4 text-xs text-slate-400">
                    Référence mission : <span className="font-mono text-slate-500">{missionId}</span>
                  </p>
                )}

                {payment?.state === 'checkout' ? (
                  <div className="mt-6 space-y-4">
                    <div className="flex items-start gap-3 rounded-2xl border border-orange-200 bg-orange-50 px-4 py-3 text-sm text-slate-700">
                      <CreditCard className="mt-0.5 h-4 w-4 shrink-0 text-[#FF6A13]" />
                      <span>
                        Paiement sécurisé via <strong>PawaPay</strong>. Vous serez redirigé pour finaliser le règlement de votre course.
                      </span>
                    </div>
                    <Button
                      onClick={handlePay}
                      className="h-13 w-full rounded-2xl bg-[#FF6A13] py-6 text-base font-semibold text-white shadow-lg shadow-orange-200 hover:bg-[#E04F08]"
                    >
                      <CreditCard className="mr-2 h-5 w-5" />
                      Payer {estimatedPrice !== null ? `${formatPrice(estimatedPrice)} XOF` : ''} avec PawaPay
                    </Button>
                    <p className="text-center text-xs text-slate-500">
                      En payant, vous confirmez votre course. Le chauffeur recevra la mission après confirmation du paiement.
                    </p>
                  </div>
                ) : payment?.state === 'unavailable' ? (
                  <div className="mt-6 flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>Le paiement en ligne n'est pas disponible pour le moment sur ce marché. La mission a été créée, mais le règlement en ligne est indisponible.</span>
                  </div>
                ) : (
                  <div className="mt-6 flex items-start gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
                    <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin" />
                    <span>Préparation du paiement…</span>
                  </div>
                )}

                <div className="mt-6">
                  <Button
                    variant="outline"
                    className="h-11 rounded-2xl border-slate-200"
                    onClick={() => { setError(null); setStep('vehicle'); }}
                  >
                    Retour
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* Colonne latérale : récap / confiance */}
          <aside className="space-y-4 lg:pt-24">
            <div className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-sm">
              <h2 className="text-sm font-semibold text-slate-900">Votre trajet</h2>
              <dl className="mt-4 space-y-4 text-sm">
                <div className="flex gap-3">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-orange-100 text-[#FF6A13]"><MapPin className="h-3.5 w-3.5" /></span>
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-slate-400">Prise en charge</dt>
                    <dd className="mt-0.5 font-medium text-slate-800">{pickup || '—'}</dd>
                  </div>
                </div>
                <div className="flex gap-3">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-700"><Navigation className="h-3.5 w-3.5" /></span>
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-slate-400">Destination</dt>
                    <dd className="mt-0.5 font-medium text-slate-800">{destination || '—'}</dd>
                  </div>
                </div>
                <div className="flex gap-3">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-700"><CalendarClock className="h-3.5 w-3.5" /></span>
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-slate-400">Date &amp; heure</dt>
                    <dd className="mt-0.5 font-medium text-slate-800">
                      {dateTime ? new Date(dateTime).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }) : '—'}
                    </dd>
                  </div>
                </div>
              </dl>
              {estimatedPrice !== null && (
                <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-4">
                  <span className="text-sm text-slate-500">Estimation</span>
                  <span className="text-lg font-bold text-[#FF6A13]">{formatPrice(estimatedPrice)} XOF</span>
                </div>
              )}
            </div>

            <div className="rounded-3xl bg-slate-900 p-5 text-white shadow-sm">
              <p className="text-sm font-semibold">Voyagez sereinement</p>
              <ul className="mt-4 space-y-3 text-sm text-slate-200">
                <li className="flex gap-2.5"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-orange-300" /><span>Chauffeurs vérifiés et véhicules contrôlés.</span></li>
                <li className="flex gap-2.5"><CreditCard className="mt-0.5 h-4 w-4 shrink-0 text-orange-300" /><span>Paiement mobile money sécurisé par PawaPay.</span></li>
                <li className="flex gap-2.5"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-orange-300" /><span>Suivi de votre chauffeur en temps réel après confirmation.</span></li>
              </ul>
            </div>
          </aside>
        </div>
      </div>
    </main>
  );
}
