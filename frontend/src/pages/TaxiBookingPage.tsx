import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@clerk/clerk-react';
import {
  AlertCircle,
  ArrowRight,
  CalendarClock,
  Car,
  CheckCircle2,
  Clock,
  CreditCard,
  Loader2,
  MapPin,
  Navigation,
  Phone,
  ShieldCheck,
} from 'lucide-react';
import { useMarket } from '../contexts/MarketContext';
import { apiClients, ApiError, type ClientProfileData } from '../lib/api';
import { createTaxiMission, cancelTaxiMission, createTaxiMissionPaymentSession, getAvailableVehicles, getTaxiMissionSummary, resolveMapLink, searchGeocode } from '../services/taxi';
import type { GeocodeResult, TaxiMissionPaymentState, TaxiMissionSummary, TaxiVehicle } from '../services/taxi';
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

function formatDuration(minutes?: number | null) {
  if (!minutes || !Number.isFinite(minutes)) return 'Durée estimée selon le trajet';
  if (minutes < 60) return `~${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `~${h} h ${m} min` : `~${h} h`;
}

function formatKm(meters?: number | null) {
  if (meters == null || !Number.isFinite(meters)) return '—';
  const km = meters / 1000;
  return `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
}

type TaxiNavState = {
  preselectVehicle?: TaxiVehicle;
  pickup?: string;
  destination?: string;
  dateTime?: string;
  phone?: string;
  estimatedPrice?: number | null;
  estimatedDurationMinutes?: number | null;
  pickupCoords?: { lat: number; lng: number } | null;
  destinationCoords?: { lat: number; lng: number } | null;
  roomId?: string | null;
  reservationId?: string | null;
};

export default function TaxiBookingPage() {
  const { market } = useMarket();
  const slug = market.toLowerCase();
  const navigate = useNavigate();
  const location = useLocation();
  const navState = (location.state || {}) as TaxiNavState;
  const searchParams = new URLSearchParams(location.search);
  const { isLoaded, isSignedIn } = useAuth();

  const [client, setClient] = useState<ClientProfileData | null>(null);
  const [clientLoading, setClientLoading] = useState(false);
  const missionParam = searchParams.get('mission') || '';
  const [step, setStep] = useState<Step>(
    navState.preselectVehicle ? 'vehicle' : missionParam ? 'payment' : 'form',
  );
  const [pickup, setPickup] = useState(navState.pickup || searchParams.get('pickup') || '');
  const [destination, setDestination] = useState(navState.destination || searchParams.get('destination') || '');
  const [dateTime, setDateTime] = useState(navState.dateTime || searchParams.get('dateTime') || '');
  const [phone, setPhone] = useState(navState.phone || searchParams.get('phone') || '');
  const [pickupCoords, setPickupCoords] = useState<{ lat: number; lng: number } | null>(navState.pickupCoords ?? null);
  const [destinationCoords] = useState<{ lat: number; lng: number } | null>(() => {
    if (navState.destinationCoords) return navState.destinationCoords;
    const lat = searchParams.get('destinationLat');
    const lng = searchParams.get('destinationLng');
    if (lat != null && lng != null && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))) {
      return { lat: Number(lat), lng: Number(lng) };
    }
    return null;
  });
  const [roomId] = useState(navState.roomId || searchParams.get('roomId') || '');
  const [reservationId] = useState(navState.reservationId || searchParams.get('reservationId') || '');
  const [pickupSuggestions, setPickupSuggestions] = useState<GeocodeResult[]>([]);
  const [pickupSearching, setPickupSearching] = useState(false);

  const [vehicles, setVehicles] = useState<TaxiVehicle[]>(navState.preselectVehicle ? [navState.preselectVehicle] : []);
  const [vehicle, setVehicle] = useState<TaxiVehicle | null>(navState.preselectVehicle || null);
  const [estimatedPrice, setEstimatedPrice] = useState<number | null>(navState.estimatedPrice ?? navState.preselectVehicle?.estimatedPrice ?? null);
  const [estimatedDurationMinutes, setEstimatedDurationMinutes] = useState<number | null>(
    navState.estimatedDurationMinutes ?? navState.preselectVehicle?.estimatedDurationMinutes ?? null,
  );
  const [payment, setPayment] = useState<TaxiMissionPaymentState | undefined>(undefined);
  const [missionId, setMissionId] = useState<string | null>(missionParam || null);
  const [missionSummary, setMissionSummary] = useState<TaxiMissionSummary | null>(null);
  const [driverReplacedNotice, setDriverReplacedNotice] = useState<string | null>(null);
  const previousDriverIdRef = useRef<string | null | undefined>(undefined);
  const sessionAttemptRef = useRef(0);
  const [loading, setLoading] = useState(false);
  const [cancelling, setCancelling] = useState(false);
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

  const runGeocode = async (
    value: string,
    setLoading: (v: boolean) => void,
    setResults: (v: GeocodeResult[]) => void,
  ) => {
    const q = value.trim();
    if (q.length < 3) { setResults([]); return; }
    setLoading(true);
    try {
      const results = await searchGeocode(q, market.toLowerCase());
      setResults(results);
    } catch {
      setResults([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (pickupCoords) { setPickupSuggestions([]); return; }
    const t = window.setTimeout(() => { void runGeocode(pickup, setPickupSearching, setPickupSuggestions); }, 350);
    return () => window.clearTimeout(t);
  }, [pickup, pickupCoords]);

  // Destination = appartement réservé (prérempli), pas de recherche de suggestions.

  // Suivi de la course après création : on attend que le chauffeur accepte
  // (le prix définitif est alors calculé avec sa position réelle), puis on
  // prépare automatiquement la session de paiement PawaPay.
  useEffect(() => {
    if (step !== 'payment' || !missionId) return;
    if (payment?.state === 'checkout' || payment?.state === 'paid') return;

    let cancelled = false;
    let timer: number | undefined;

    const poll = async () => {
      try {
        const summary = await getTaxiMissionSummary(missionId);
        if (cancelled) return;
        setMissionSummary(summary);
        const nextDriverId = summary.driver?.id ?? null;
        if (previousDriverIdRef.current === undefined) {
          previousDriverIdRef.current = nextDriverId;
        } else if (
          nextDriverId &&
          previousDriverIdRef.current &&
          nextDriverId !== previousDriverIdRef.current
        ) {
          const driverName = summary.driver?.name || 'Nouveau chauffeur';
          const vehicleDesc = summary.vehicle
            ? `${[summary.vehicle.brand, summary.vehicle.model].filter(Boolean).join(' ')}${
                summary.vehicle.licensePlate ? ` (${summary.vehicle.licensePlate})` : ''
              }`.trim()
            : '';
          setDriverReplacedNotice(
            `Votre chauffeur a été remplacé : ${driverName}${vehicleDesc ? ` — ${vehicleDesc}` : ''}.`,
          );
          previousDriverIdRef.current = nextDriverId;
        } else if (nextDriverId) {
          previousDriverIdRef.current = nextDriverId;
        }
        if (summary.pickupAddress) setPickup((prev) => prev || summary.pickupAddress);
        if (summary.destinationAddress) setDestination((prev) => prev || summary.destinationAddress);

        if (summary.status === 'cancelled') {
          setError('Cette course a été annulée.');
          return;
        }
        if (summary.priceFinalized) {
          setEstimatedPrice(summary.price);
          if (summary.pricing?.estimatedDurationMinutes != null) {
            setEstimatedDurationMinutes(summary.pricing.estimatedDurationMinutes);
          }
        }
        if (summary.isPaid) {
          setPayment({ state: 'paid' });
          return;
        }
        if (summary.payment) {
          setError(null);
          setPayment({ state: 'checkout', session: summary.payment.session });
          return;
        }
        if (summary.priceFinalized && summary.canPay) {
          // Prix définitif connu : création (ou réutilisation) du checkout.
          const now = Date.now();
          if (now - sessionAttemptRef.current > 15_000) {
            sessionAttemptRef.current = now;
            try {
              const session = await createTaxiMissionPaymentSession(missionId);
              if (cancelled) return;
              if (session.state === 'paid') {
                setError(null);
                setPayment({ state: 'paid' });
                return;
              }
              setError(null);
              setPayment({ state: 'checkout', session: session.session });
              return;
            } catch {
              if (!cancelled) {
                setError('Préparation du paiement momentanément indisponible. Nouvelle tentative…');
              }
            }
          }
        }
      } catch {
        // Erreur réseau passagère : on réessaie au prochain tick.
      }
      if (!cancelled) timer = window.setTimeout(poll, 5_000);
    };

    void poll();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [step, missionId, payment?.state]);

  const fetchJourneyVehicles = async () => {
    if (!client || !pickupCoords) return null;
    return getAvailableVehicles({
      clientId: client.id,
      pickupTime: new Date(dateTime).toISOString(),
      pickupLocation: pickup.trim(),
      destinationLocation: destination.trim(),
      pickupLat: pickupCoords.lat,
      pickupLng: pickupCoords.lng,
      destinationLat: destinationCoords?.lat ?? null,
      destinationLng: destinationCoords?.lng ?? null,
      roomId: roomId || null,
      reservationId: reservationId || null,
      market,
    });
  };

  const vehiclesFromResponse = (
    res: NonNullable<Awaited<ReturnType<typeof getAvailableVehicles>>>,
  ) => (res.vehicles ?? res.availableVehicles ?? (res.vehicle ? [res.vehicle] : [])) as TaxiVehicle[];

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
    if (!pickupCoords) {
      setError('Sélectionnez une adresse de prise en charge dans les suggestions pour calculer le prix.');
      return;
    }
    if (!destinationCoords && !roomId && !reservationId) {
      setError('Destination introuvable. Ouvrez la réservation pour réserver un taxi.');
      return;
    }
    setLoading(true);
    try {
      const res = await fetchJourneyVehicles();
      if (!res) {
        setError('Votre profil client est en cours de chargement. Réessayez dans un instant.');
        return;
      }
      const list = vehiclesFromResponse(res);
      if (!list.length) {
        setError('Aucun véhicule disponible pour ce trajet à cette heure. Essayez un autre créneau.');
        return;
      }
      setVehicles(list);
      setVehicle(list[0]);
      setEstimatedPrice(list[0].estimatedPrice ?? res.estimatedPrice ?? null);
      setEstimatedDurationMinutes(list[0].estimatedDurationMinutes ?? res.estimatedDurationMinutes ?? null);
      setStep('vehicle');
    } catch (err) {
      const detail = err instanceof Error && err.message ? err.message : '';
      setError(
        detail && !/failed to fetch|network/i.test(detail)
          ? `Impossible de rechercher un véhicule : ${detail}`
          : 'Impossible de rechercher un véhicule pour ce trajet. Vérifiez votre connexion et réessayez.',
      );
    } finally {
      setLoading(false);
    }
  };

  const selectVehicle = (v: TaxiVehicle) => {
    setVehicle(v);
    setEstimatedPrice(v.estimatedPrice ?? estimatedPrice);
    setEstimatedDurationMinutes(v.estimatedDurationMinutes ?? estimatedDurationMinutes);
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
        pickupLat: pickupCoords?.lat ?? null,
        pickupLng: pickupCoords?.lng ?? null,
        destinationLat: destinationCoords?.lat ?? null,
        destinationLng: destinationCoords?.lng ?? null,
        roomId: roomId || null,
        reservationId: reservationId || null,
      });
      setMissionId(res.missionId);
      setMissionSummary(null);
      setEstimatedPrice(res.estimatedPrice);
      if (res.estimatedDurationMinutes != null) {
        setEstimatedDurationMinutes(res.estimatedDurationMinutes);
      }
      sessionAttemptRef.current = 0;
      previousDriverIdRef.current = undefined;
      setDriverReplacedNotice(null);
      setPayment(res.payment ?? { state: 'awaiting_acceptance' });
      setStep('payment');
    } catch (err) {
      const isDriverBusy =
        err instanceof ApiError &&
        err.status === 409 &&
        (err.detail as { code?: string } | undefined)?.code === 'DRIVER_BUSY';
      if (isDriverBusy) {
        try {
          const res = await fetchJourneyVehicles();
          const list = res
            ? vehiclesFromResponse(res).filter((v) => v.id !== vehicle.id)
            : [];
          if (list.length > 0) {
            setVehicles(list);
            setVehicle(list[0]);
            setEstimatedPrice(list[0].estimatedPrice ?? res?.estimatedPrice ?? null);
            setEstimatedDurationMinutes(
              list[0].estimatedDurationMinutes ?? res?.estimatedDurationMinutes ?? null,
            );
            setError(
              'Ce chauffeur vient d’être pris. Voici les chauffeurs disponibles : choisissez-en un autre.',
            );
          } else {
            setVehicles([]);
            setVehicle(null);
            setError(
              'Ce chauffeur vient d’être pris et aucun autre chauffeur n’est disponible pour le moment. Modifiez votre trajet ou réessayez dans un instant.',
            );
          }
        } catch {
          setError(
            'Ce chauffeur n’est plus disponible. Impossible de recharger la liste des chauffeurs : réessayez dans un instant.',
          );
        }
        return;
      }
      const detail = err instanceof Error && err.message ? err.message : '';
      setError(
        detail && !/failed to fetch|network/i.test(detail)
          ? `La création de la mission a échoué : ${detail}`
          : 'La création de la mission a échoué. Merci de réessayer.',
      );
    } finally {
      setLoading(false);
    }
  };

  const handlePay = () => {
    if (!payment || payment.state !== 'checkout') return;
    window.location.href = payment.session.checkoutUrl;
  };

  const refundLabel = (state?: string | null) => {
    switch (state) {
      case 'requested':
      case 'processing':
        return 'Remboursement en cours';
      case 'succeeded':
        return 'Remboursé';
      case 'failed':
        return 'Remboursement en échec (support contacté)';
      case 'manual_required':
        return 'Remboursement manuel requis';
      default:
        return null;
    }
  };

  const handleCancelMission = async () => {
    if (!missionId || cancelling) return;
    const ok = window.confirm('Annuler cette course ? Si elle a déjà été payée, le remboursement sera lancé automatiquement.');
    if (!ok) return;
    setCancelling(true);
    setError(null);
    try {
      const res = await cancelTaxiMission(missionId);
      setMissionSummary((prev) => prev ? { ...prev, status: 'cancelled', canPay: false, refund: res.refund ?? prev.refund } : prev);
      setPayment(undefined);
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Annulation impossible.';
      setError(detail);
    } finally {
      setCancelling(false);
    }
  };

  const priceFinalized = missionSummary?.priceFinalized ?? false;
  const driverLabel = missionSummary?.driver?.name || vehicle?.driverName || 'Votre chauffeur';
  const vehicleLabel = missionSummary?.vehicle
    ? `${missionSummary.vehicle.brand} ${missionSummary.vehicle.model ?? ''} • ${missionSummary.vehicle.licensePlate ?? ''}`.trim()
    : vehicle
      ? `${vehicle.brand} ${vehicle.model} • ${vehicle.licensePlate}`
      : 'Véhicule confirmé';

  const canCancelMission = !!missionSummary && ['pending', 'accepted'].includes(missionSummary.status);
  const refundText = refundLabel(missionSummary?.refund?.state);

  const detailLink = (v: TaxiVehicle) => {
    const params = new URLSearchParams({
      pickup: pickup,
      destination: destination,
      dateTime: dateTime,
      phone: phone,
      price: String(v.estimatedPrice ?? estimatedPrice ?? ''),
      duration: String(v.estimatedDurationMinutes ?? estimatedDurationMinutes ?? ''),
    });
    if (pickupCoords) { params.set('pickupLat', String(pickupCoords.lat)); params.set('pickupLng', String(pickupCoords.lng)); }
    if (destinationCoords) { params.set('destinationLat', String(destinationCoords.lat)); params.set('destinationLng', String(destinationCoords.lng)); }
    if (roomId) params.set('roomId', roomId);
    if (reservationId) params.set('reservationId', reservationId);
    return `/reservation/taxi/vehicule/${encodeURIComponent(v.id)}?${params.toString()}`;
  };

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
              <Button className="h-12 w-full rounded-xl bg-[#FF6A13] px-8 text-white hover:bg-[#E04F08] sm:w-auto" onClick={() => navigate(`${homePath}/login`)}>
                Se connecter
              </Button>
              <Button variant="outline" className="h-12 w-full rounded-xl border-slate-200 sm:w-auto" onClick={() => navigate(`${homePath}/inscription`)}>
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
          <div>
            <header className="mb-6">
              <div className="mb-4 inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-[#FF6A13] to-[#E04F08] text-white shadow-lg shadow-orange-200">
                <Car className="h-7 w-7" />
              </div>
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#FF6A13]">Course privée</p>
              <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
                {step === 'form' && 'Où allez-vous ?'}
                {step === 'vehicle' && 'Choisissez votre taxi'}
                {step === 'payment' && 'Confirmez votre course'}
              </h1>
              <p className="mt-2 max-w-xl text-sm leading-6 text-slate-600 sm:text-base">
                {step === 'form' && 'Indiquez votre trajet et l’heure de prise en charge. Nous vous trouvons les taxis disponibles.'}
                {step === 'vehicle' && 'Comparez les taxis disponibles, consultez les détails, puis choisissez celui qui vous convient.'}
                {step === 'payment' && 'Réglez en ligne pour confirmer la réservation. Le chauffeur sera notifié.'}
              </p>
            </header>

            <Stepper current={step} />

            {step === 'form' && (
              <div className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xl shadow-slate-200/40 sm:p-8">
                <form onSubmit={handleSearch} className="space-y-5">
                  <div className="grid gap-5 md:grid-cols-2">
                    <div className="relative">
                      <label htmlFor="pickup" className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-700">
                        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-orange-100 text-[#FF6A13]"><MapPin className="h-3.5 w-3.5" /></span>
                        Point de prise en charge
                      </label>
                      <input
                        id="pickup"
                        className={inputClass}
                        placeholder="Ex. Aéroport, Cotonou (ou collez un lien Google Maps)"
                        value={pickup}
                        onChange={(e) => {
                          const v = e.target.value;
                          setPickup(v);
                          setPickupCoords(null);
                          if (/https?:\/\/(www\.)?(google\.[^/]+\/maps|maps\.app\.goo\.gl|goo\.gl\/maps)/i.test(v.trim())) {
                            void resolveMapLink(v.trim()).then((r) => {
                              if (r) { setPickup(r.label); setPickupCoords({ lat: r.lat, lng: r.lng }); setPickupSuggestions([]); }
                            }).catch(() => {});
                          }
                        }}
                        autoComplete="off"
                        required
                      />
                      {pickupSearching && <p className="mt-1 text-xs text-slate-400">Recherche d'adresses…</p>}
                      {!pickupCoords && pickup.trim().length >= 3 && <p className="mt-1 text-xs text-slate-400">Sélectionnez une suggestion pour localiser précisément le point de départ.</p>}
                      {pickupCoords && <p className="mt-1 text-xs text-emerald-600">Position GPS enregistrée.</p>}
                      {pickupSuggestions.length > 0 && !pickupCoords && (
                        <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-lg">
                          {pickupSuggestions.map((s) => (
                            <button
                              key={`${s.lat}-${s.lng}-${s.label}`}
                              type="button"
                              className="block w-full px-4 py-3 text-left text-sm text-slate-700 hover:bg-orange-50"
                              onClick={() => { setPickup(s.label); setPickupCoords({ lat: s.lat, lng: s.lng }); setPickupSuggestions([]); }}
                            >
                              {s.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <div>
                      <label htmlFor="destination" className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-700">
                        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-slate-700"><Navigation className="h-3.5 w-3.5" /></span>
                        Destination (appartement réservé)
                      </label>
                      <input
                        id="destination"
                        className={`${inputClass} bg-slate-50 text-slate-700`}
                        value={destination}
                        readOnly
                        placeholder="Ouvrez depuis une réservation pour définir la destination"
                        required
                      />
                      <p className="mt-1 text-xs text-slate-400">La destination correspond à l'appartement réservé.</p>
                    </div>
                  </div>

                  <div className="grid gap-5 md:grid-cols-2">
                    <div>
                      <label htmlFor="dateTime" className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-700">
                        <CalendarClock className="h-4 w-4 text-[#FF6A13]" /> Date &amp; heure
                      </label>
                      <input id="dateTime" type="datetime-local" className={inputClass} value={dateTime} onChange={(e) => setDateTime(e.target.value)} required />
                    </div>
                    <div>
                      <label htmlFor="phone" className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-700">
                        <Phone className="h-4 w-4 text-[#FF6A13]" /> Téléphone
                      </label>
                      <input id="phone" type="tel" className={inputClass} placeholder="+225 07 00 00 00 00" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" />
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
                      {clientLoading ? 'Chargement de votre profil…' : client ? `Connecté en tant que ${(client.prenom ?? '') + ' ' + (client.nom ?? '')}`.trim() : 'Profil client requis pour réserver.'}
                    </p>
                    <button type="submit" disabled={loading || clientLoading} className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#FF6A13] px-8 text-sm font-semibold text-white shadow-lg shadow-orange-200 transition hover:bg-[#E04F08] disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto">
                      {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : <Car className="h-5 w-5" />}
                      {loading ? 'Recherche…' : 'Voir les taxis disponibles'}
                    </button>
                  </div>
                </form>
              </div>
            )}

            {step === 'vehicle' && (
              <div className="space-y-4">
                {vehicles.map((v) => {
                  const selected = vehicle?.id === v.id;
                  const price = v.estimatedPrice ?? estimatedPrice;
                  const duration = v.estimatedDurationMinutes ?? estimatedDurationMinutes;
                  return (
                    <div key={v.id} className={`rounded-3xl border bg-white p-5 shadow-sm transition sm:p-6 ${selected ? 'border-[#FF6A13] ring-2 ring-orange-100' : 'border-slate-200/80 hover:border-orange-200'}`}>
                      <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
                        <div className="flex items-start gap-4">
                          <div className="h-20 w-28 shrink-0 overflow-hidden rounded-2xl bg-orange-50 ring-1 ring-orange-100">
                            {v.photos?.[0] ? (
                              <img src={v.photos[0]} alt={`${v.brand} ${v.model}`} className="h-full w-full object-cover" loading="lazy" />
                            ) : (
                              <div className="flex h-full w-full items-center justify-center text-[#FF6A13]">
                                <Car className="h-8 w-8" />
                              </div>
                            )}
                          </div>
                          <div>
                            <p className="text-lg font-semibold text-slate-900">{v.driverName || 'Chauffeur'}</p>
                            <p className="mt-0.5 text-sm text-slate-600">{v.brand} {v.model} • {v.year}</p>
                            <div className="mt-2 flex flex-wrap gap-2">
                              <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">{v.licensePlate}</span>
                              <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium capitalize text-slate-700">{v.type || 'Standard'}</span>
                              {v.hasAc && <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">Climatisé</span>}
                              {v.hasWiFi && <span className="inline-flex items-center rounded-full bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700">Wi-Fi</span>}
                            </div>
                          </div>
                        </div>

                        <div className="rounded-2xl bg-orange-50 px-5 py-4 text-left sm:min-w-[180px] sm:text-right">
                          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Prix estimé</p>
                          <p className="mt-1 text-2xl font-bold text-[#FF6A13]">{price != null ? `${formatPrice(price)} XOF` : '—'}</p>
                          <p className="mt-2 flex items-center gap-1.5 text-xs text-slate-600 sm:justify-end">
                            <Clock className="h-3.5 w-3.5" />
                            {formatDuration(duration)}
                          </p>
                          {v.pricing && (
                            <p className="mt-1 text-[11px] leading-4 text-slate-500 sm:text-right">
                              Approche {formatKm(v.pricing.approachDistanceMeters)}
                              <br />
                              Trajet {formatKm(v.pricing.tripDistanceMeters)}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="mt-5 flex flex-col gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
                        <Link
                          to={detailLink(v)}
                          state={{ vehicle: v, pickup, destination, dateTime, phone, estimatedPrice: price, estimatedDurationMinutes: duration, clientId: client?.id, pickupCoords, destinationCoords, roomId, reservationId }}
                          className="inline-flex items-center justify-center rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-700 transition hover:border-[#FF6A13] hover:text-[#FF6A13]"
                        >
                          Voir les détails
                        </Link>
                        <button
                          type="button"
                          onClick={() => selectVehicle(v)}
                          className={`inline-flex items-center justify-center rounded-xl px-5 py-2.5 text-sm font-semibold transition ${selected ? 'bg-[#FF6A13] text-white' : 'bg-orange-50 text-[#FF6A13] hover:bg-orange-100'}`}
                        >
                          {selected ? 'Taxi sélectionné' : 'Choisir ce taxi'}
                        </button>
                      </div>
                    </div>
                  );
                })}

                {error && (
                  <div role="alert" className="flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                <div className="flex flex-col-reverse gap-3 pt-2 sm:flex-row sm:justify-end">
                  <Button variant="outline" className="h-12 rounded-2xl border-slate-200 px-6" onClick={() => { setError(null); setStep('form'); }}>
                    Modifier le trajet
                  </Button>
                  <button
                    type="button"
                    className="inline-flex h-12 items-center justify-center rounded-2xl bg-[#FF6A13] px-6 text-sm font-semibold text-white transition hover:bg-[#E04F08] disabled:cursor-not-allowed disabled:opacity-60"
                    onClick={handleContinueToPayment}
                    disabled={loading || !vehicle}
                  >
                    {loading ? <Loader2 className="mr-2 h-5 w-5 animate-spin" /> : <ArrowRight className="mr-2 h-5 w-5" />}
                    Continuer vers le paiement
                  </button>
                </div>
              </div>
            )}

            {step === 'payment' && (
              <div className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xl shadow-slate-200/40 sm:p-8">
                <div className="flex flex-col gap-4 rounded-2xl bg-gradient-to-r from-orange-50 to-amber-50 p-5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-4">
                    <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-white text-[#FF6A13] shadow-sm ring-1 ring-orange-100">
                      <Car className="h-6 w-6" />
                    </div>
                    <div>
                      <p className="font-semibold text-slate-900">{driverLabel}</p>
                      <p className="text-sm text-slate-600">{vehicleLabel}</p>
                      <p className="mt-1 text-xs text-slate-500">{formatDuration(estimatedDurationMinutes)}</p>
                    </div>
                  </div>
                  <div className="text-left sm:text-right">
                    <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                      {priceFinalized ? 'Total à payer' : 'Estimation'}
                    </p>
                    <p className="text-2xl font-bold text-[#FF6A13]">{estimatedPrice !== null ? `${formatPrice(estimatedPrice)} XOF` : '—'}</p>
                  </div>
                </div>

                {missionSummary?.status === 'pending' && !missionSummary.driver && (
                  <div role="status" className="mt-5 flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                    <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin" />
                    <span>
                      Votre chauffeur n’est plus disponible. Nous recherchons un autre chauffeur…
                    </span>
                  </div>
                )}

                {driverReplacedNotice && (
                  <div role="status" className="mt-5 flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{driverReplacedNotice}</span>
                  </div>
                )}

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

                {missionId && <p className="mt-4 text-xs text-slate-400">Référence mission : <span className="font-mono text-slate-500">{missionId}</span></p>}

                {error && (
                  <div role="alert" className="mt-5 flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                {missionSummary?.status === 'cancelled' ? (
                  <div className="mt-6 space-y-3">
                    <div className="flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>Cette course a été annulée.</span>
                    </div>
                    {refundText && (
                      <div className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
                        <CreditCard className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
                        <span>{refundText}</span>
                      </div>
                    )}
                  </div>
                ) : payment?.state === 'checkout' ? (
                  <div className="mt-6 space-y-4">
                    <div className="flex items-start gap-3 rounded-2xl border border-orange-200 bg-orange-50 px-4 py-3 text-sm text-slate-700">
                      <CreditCard className="mt-0.5 h-4 w-4 shrink-0 text-[#FF6A13]" />
                      <span>Paiement sécurisé via <strong>PawaPay</strong> du prix définitif confirmé par le chauffeur.</span>
                    </div>
                    <Button onClick={handlePay} className="h-13 w-full rounded-2xl bg-[#FF6A13] py-6 text-base font-semibold text-white shadow-lg shadow-orange-200 hover:bg-[#E04F08]">
                      <CreditCard className="mr-2 h-5 w-5" />
                      Payer {estimatedPrice !== null ? `${formatPrice(estimatedPrice)} XOF` : ''} avec PawaPay
                    </Button>
                    <p className="text-center text-xs text-slate-500">Le chauffeur démarrera la course dès confirmation du paiement.</p>
                  </div>
                ) : payment?.state === 'paid' ? (
                  <div className="mt-6 flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>Course payée. Votre chauffeur est informé et va démarrer la prise en charge.</span>
                  </div>
                ) : payment?.state === 'unavailable' ? (
                  <div className="mt-6 flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>Le paiement en ligne n'est pas disponible pour le moment sur ce marché. La mission a été créée, mais le règlement en ligne est indisponible.</span>
                  </div>
                ) : (
                  <div className="mt-6 space-y-3">
                    <div className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
                      <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin" />
                      <span>
                        {priceFinalized
                          ? 'Le chauffeur a accepté. Préparation du paiement sécurisé…'
                          : "En attente de l'acceptation du chauffeur. Le prix définitif sera calculé avec sa position au départ."}
                      </span>
                    </div>
                    {priceFinalized ? (
                      <div className="rounded-2xl border border-orange-200 bg-orange-50 px-4 py-3 text-sm text-slate-700">
                        Prix définitif : <strong>{estimatedPrice !== null ? `${formatPrice(estimatedPrice)} XOF` : '—'}</strong>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500">
                        Prix indicatif : {estimatedPrice !== null ? `${formatPrice(estimatedPrice)} XOF` : '—'} — il peut évoluer selon la position réelle du chauffeur.
                      </p>
                    )}
                  </div>
                )}

                {canCancelMission && (
                  <div className="mt-6">
                    <button
                      type="button"
                      onClick={() => void handleCancelMission()}
                      disabled={cancelling}
                      className="inline-flex h-11 w-full items-center justify-center rounded-2xl border border-red-200 bg-white px-5 text-sm font-semibold text-red-600 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {cancelling ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                      {cancelling ? 'Annulation…' : 'Annuler la course'}
                    </button>
                    <p className="mt-2 text-center text-xs text-slate-500">Si la course a déjà été payée, le remboursement sera lancé automatiquement.</p>
                  </div>
                )}

                {!missionId && (
                  <div className="mt-6">
                    <Button variant="outline" className="h-11 rounded-2xl border-slate-200" onClick={() => { setError(null); setStep('vehicle'); }}>
                      Retour
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>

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
                    <dd className="mt-0.5 font-medium text-slate-800">{dateTime ? new Date(dateTime).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }) : '—'}</dd>
                  </div>
                </div>
                <div className="flex gap-3">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-700"><Clock className="h-3.5 w-3.5" /></span>
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-slate-400">Durée estimée</dt>
                    <dd className="mt-0.5 font-medium text-slate-800">{formatDuration(estimatedDurationMinutes)}</dd>
                  </div>
                </div>
              </dl>
              {estimatedPrice !== null && (
                <div className="mt-5 border-t border-slate-100 pt-4">
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-slate-500">Estimation</span>
                    <span className="text-lg font-bold text-[#FF6A13]">{formatPrice(estimatedPrice)} XOF</span>
                  </div>
                  {(missionSummary?.totalDistanceMeters ?? vehicle?.pricing?.totalDistanceMeters) != null && (
                    <p className="mt-1 text-right text-[11px] text-slate-500">
                      {formatKm(missionSummary?.totalDistanceMeters ?? vehicle?.pricing?.totalDistanceMeters)} facturés
                    </p>
                  )}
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
