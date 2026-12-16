import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '@clerk/clerk-react';
import { AlertCircle, ArrowLeft, CalendarClock, Car, CheckCircle2, Clock, Loader2, MapPin, Navigation, ShieldCheck } from 'lucide-react';
import { apiClients } from '../lib/api';
import { getTaxiVehicleDetail, type TaxiVehicle } from '../services/taxi';
import { useMarket } from '../contexts/MarketContext';
import { Button } from '../components/ui/button';

type NavState = {
  vehicle?: TaxiVehicle;
  pickup?: string;
  destination?: string;
  dateTime?: string;
  phone?: string;
  estimatedPrice?: number | null;
  estimatedDurationMinutes?: number | null;
  clientId?: string;
  pickupCoords?: { lat: number; lng: number } | null;
  destinationCoords?: { lat: number; lng: number } | null;
  roomId?: string | null;
  reservationId?: string | null;
};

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

function normalizeVehicle(raw: any, fallbackId: string): TaxiVehicle {
  return {
    id: raw?.id ?? raw?.vehicle_id ?? fallbackId,
    driverId: raw?.driver_id ?? raw?.driverId ?? '',
    driverName: raw?.driverName ?? ((`${raw?.first_name ?? ''} ${raw?.last_name ?? ''}`.trim()) || 'Chauffeur'),
    brand: raw?.brand ?? '',
    model: raw?.model ?? '',
    year: Number(raw?.year ?? 0),
    type: raw?.type ?? 'Standard',
    hasAc: Boolean(raw?.has_ac ?? raw?.hasAc),
    hasWiFi: Boolean(raw?.has_wifi ?? raw?.hasWiFi),
    licensePlate: raw?.license_plate ?? raw?.licensePlate ?? '',
    photos: Array.isArray(raw?.photos) ? raw.photos : [],
    currentMissionId: raw?.current_mission_id ?? raw?.currentMissionId ?? null,
  };
}

export default function TaxiVehicleDetailPage() {
  const { vehicleId = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { market } = useMarket();
  const { isLoaded, isSignedIn } = useAuth();
  const state = (location.state || {}) as NavState;
  const params = new URLSearchParams(location.search);

  const [vehicle, setVehicle] = useState<TaxiVehicle | null>(state.vehicle ?? null);
  const [price, setPrice] = useState<number | null>(state.estimatedPrice ?? (params.get('price') ? Number(params.get('price')) : null));
  const [duration, setDuration] = useState<number | null>(state.estimatedDurationMinutes ?? (params.get('duration') ? Number(params.get('duration')) : null));
  const [loading, setLoading] = useState(!state.vehicle);
  const [error, setError] = useState<string | null>(null);

  const pickup = state.pickup ?? params.get('pickup') ?? '';
  const destination = state.destination ?? params.get('destination') ?? '';
  const dateTime = state.dateTime ?? params.get('dateTime') ?? '';
  const phone = state.phone ?? params.get('phone') ?? '';
  const pickupCoords = state.pickupCoords ?? (params.get('pickupLat') && params.get('pickupLng') ? { lat: Number(params.get('pickupLat')), lng: Number(params.get('pickupLng')) } : null);
  const destinationCoords = state.destinationCoords ?? (params.get('destinationLat') && params.get('destinationLng') ? { lat: Number(params.get('destinationLat')), lng: Number(params.get('destinationLng')) } : null);
  const roomId = state.roomId ?? params.get('roomId') ?? null;
  const reservationId = state.reservationId ?? params.get('reservationId') ?? null;

  useEffect(() => {
    if (state.vehicle) return;
    if (!isLoaded) return;
    if (!isSignedIn) { setLoading(false); return; }
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        const client = await apiClients.getMe();
        const res = await getTaxiVehicleDetail({
          vehicleId,
          clientId: client.id,
          pickupLat: pickupCoords?.lat ?? null,
          pickupLng: pickupCoords?.lng ?? null,
          destinationLat: destinationCoords?.lat ?? null,
          destinationLng: destinationCoords?.lng ?? null,
          roomId,
          reservationId,
          market,
        });
        if (cancelled) return;
        setVehicle(normalizeVehicle(res.vehicle, vehicleId));
        if (res.estimatedPrice != null) setPrice(res.estimatedPrice);
        if (res.estimatedDurationMinutes != null) setDuration(res.estimatedDurationMinutes);
      } catch {
        if (!cancelled) setError('Impossible de charger les détails de ce taxi.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [isLoaded, isSignedIn, state.vehicle, vehicleId, pickupCoords?.lat, pickupCoords?.lng, destinationCoords?.lat, destinationCoords?.lng, roomId, reservationId, market]);

  const homePath = `/${market.toLowerCase()}`;

  const handleChoose = () => {
    if (!vehicle) return;
    navigate('/reservation/taxi', {
      state: {
        preselectVehicle: { ...vehicle, estimatedPrice: price ?? undefined, estimatedDurationMinutes: duration ?? undefined },
        pickup,
        destination,
        dateTime,
        phone,
        estimatedPrice: price,
        estimatedDurationMinutes: duration,
        pickupCoords,
        destinationCoords,
        roomId,
        reservationId,
      },
    });
  };

  return (
    <main className="min-h-[70vh] bg-gradient-to-b from-orange-50/70 via-white to-slate-50">
      <div className="mx-auto w-full max-w-4xl px-4 pb-16 pt-8 sm:px-6 lg:px-8">
        <nav aria-label="Fil d'Ariane" className="mb-6 flex items-center gap-2 text-sm text-slate-500">
          <Link to={homePath} className="transition hover:text-[#FF6A13]">Accueil</Link>
          <span aria-hidden="true" className="text-slate-300">/</span>
          <Link to="/reservation/taxi" className="transition hover:text-[#FF6A13]">Réserver un taxi</Link>
          <span aria-hidden="true" className="text-slate-300">/</span>
          <span aria-current="page" className="font-medium text-slate-700">Détails du taxi</span>
        </nav>

        <button type="button" onClick={() => navigate(-1)} className="mb-5 inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-[#FF6A13]">
          <ArrowLeft className="h-4 w-4" /> Retour
        </button>

        {loading ? (
          <div className="flex items-center justify-center rounded-3xl border border-slate-200 bg-white p-12 text-slate-500">
            <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Chargement des détails…
          </div>
        ) : error || !vehicle ? (
          <div className="rounded-3xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
            <div className="flex items-start gap-3"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /><span>{error || 'Taxi introuvable.'}</span></div>
          </div>
        ) : (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
            <div className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-xl shadow-slate-200/40 sm:p-8">
              {vehicle.photos?.length ? (
                <div className="mb-6 grid gap-3 sm:grid-cols-2">
                  {vehicle.photos.slice(0, 2).map((photo, idx) => (
                    <div key={photo + idx} className="overflow-hidden rounded-2xl bg-slate-100">
                      <img src={photo} alt={`${vehicle.brand} ${vehicle.model} ${idx + 1}`} className="h-52 w-full object-cover" loading="lazy" />
                    </div>
                  ))}
                </div>
              ) : null}
              <div className="flex items-start gap-4">
                <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-orange-50 text-[#FF6A13] ring-1 ring-orange-100">
                  <Car className="h-8 w-8" />
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#FF6A13]">Détails du taxi</p>
                  <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">{vehicle.driverName}</h1>
                  <p className="mt-1 text-sm text-slate-600">{vehicle.brand} {vehicle.model} • {vehicle.year}</p>
                </div>
              </div>

              <div className="mt-6 grid gap-4 sm:grid-cols-2">
                <div className="rounded-2xl bg-slate-50 p-4">
                  <p className="text-xs font-medium uppercase tracking-wide text-slate-400">Véhicule</p>
                  <p className="mt-1 font-semibold text-slate-900">{vehicle.brand} {vehicle.model}</p>
                  <p className="text-sm text-slate-600">Année {vehicle.year || '—'}</p>
                </div>
                <div className="rounded-2xl bg-slate-50 p-4">
                  <p className="text-xs font-medium uppercase tracking-wide text-slate-400">Immatriculation</p>
                  <p className="mt-1 font-semibold text-slate-900">{vehicle.licensePlate || '—'}</p>
                  <p className="text-sm capitalize text-slate-600">{vehicle.type || 'Standard'}</p>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium ${vehicle.hasAc ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                  <CheckCircle2 className="h-3.5 w-3.5" /> {vehicle.hasAc ? 'Climatisé' : 'Climatisation non indiquée'}
                </span>
                <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium ${vehicle.hasWiFi ? 'bg-blue-50 text-blue-700' : 'bg-slate-100 text-slate-500'}`}>
                  <CheckCircle2 className="h-3.5 w-3.5" /> {vehicle.hasWiFi ? 'Wi-Fi' : 'Wi-Fi non indiqué'}
                </span>
              </div>

              {(pickup || destination) && (
                <div className="mt-6 rounded-2xl border border-slate-100 bg-slate-50/70 p-4">
                  <p className="text-sm font-semibold text-slate-900">Trajet demandé</p>
                  <dl className="mt-3 space-y-3 text-sm">
                    {pickup && <div className="flex gap-3"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#FF6A13]" /><div><dt className="text-xs uppercase tracking-wide text-slate-400">Prise en charge</dt><dd className="text-slate-800">{pickup}</dd></div></div>}
                    {destination && <div className="flex gap-3"><Navigation className="mt-0.5 h-4 w-4 shrink-0 text-slate-600" /><div><dt className="text-xs uppercase tracking-wide text-slate-400">Destination</dt><dd className="text-slate-800">{destination}</dd></div></div>}
                    {dateTime && <div className="flex gap-3"><CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-slate-600" /><div><dt className="text-xs uppercase tracking-wide text-slate-400">Date &amp; heure</dt><dd className="text-slate-800">{new Date(dateTime).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })}</dd></div></div>}
                  </dl>
                </div>
              )}

              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <Button variant="outline" className="h-12 rounded-2xl border-slate-200" onClick={() => navigate(-1)}>Retour</Button>
                <button type="button" onClick={handleChoose} className="inline-flex h-12 items-center justify-center rounded-2xl bg-[#FF6A13] px-6 text-sm font-semibold text-white transition hover:bg-[#E04F08]">
                  Choisir ce taxi
                </button>
              </div>
            </div>

            <aside className="space-y-4">
              <div className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-sm">
                <p className="text-sm font-semibold text-slate-900">Tarif & durée</p>
                <div className="mt-4 space-y-4">
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wide text-slate-400">Prix estimé</p>
                    <p className="mt-1 text-2xl font-bold text-[#FF6A13]">{price != null ? `${formatPrice(price)} XOF` : '—'}</p>
                  </div>
                  <div className="flex items-start gap-3">
                    <Clock className="mt-0.5 h-4 w-4 text-slate-500" />
                    <div>
                      <p className="text-xs font-medium uppercase tracking-wide text-slate-400">Durée approximative</p>
                      <p className="mt-1 text-sm font-medium text-slate-800">{formatDuration(duration)}</p>
                    </div>
                  </div>
                </div>
                <p className="mt-4 text-xs text-slate-500">Le prix et la durée sont des estimations. Le montant final est confirmé avant le paiement.</p>
              </div>

              <div className="rounded-3xl bg-slate-900 p-5 text-white shadow-sm">
                <p className="text-sm font-semibold">Sécurité</p>
                <ul className="mt-4 space-y-3 text-sm text-slate-200">
                  <li className="flex gap-2.5"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-orange-300" /><span>Chauffeur et véhicule vérifiés.</span></li>
                  <li className="flex gap-2.5"><Car className="mt-0.5 h-4 w-4 shrink-0 text-orange-300" /><span>Réservation confirmée après paiement.</span></li>
                </ul>
              </div>
            </aside>
          </div>
        )}
      </div>
    </main>
  );
}
