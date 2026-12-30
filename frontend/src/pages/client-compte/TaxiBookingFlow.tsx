import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@clerk/clerk-react';
import { useNavigate, useLocation } from 'react-router-dom';
import { marketSlugFromPath, useMarket } from '../../contexts/MarketContext';
import { apiClients, ApiError, type ClientProfileData, setAuthTokenGetter } from '../../lib/api';
import { formatPrice } from '../../lib/roomDisplay';
import {
  cancelTaxiMission,
  createTaxiMission,
  createTaxiMissionPaymentSession,
  getAvailableVehicles,
  getTaxiMissionSummary,
  getTaxiVehicleDetail,
  resolveMapLink,
  searchGeocode,
} from '../../services/taxi';
import type {
  ClientMissionRow,
  GeocodeResult,
  TaxiMissionSummary,
  TaxiVehicle,
} from '../../services/taxi';
import ClientIcon from '../../components/client/ClientIcon';

/**
 * Flux "Réserver un taxi" partagé entre :
 *  - la modale ouverte depuis la fiche d'un séjour (mode 'with_reservation') ;
 *  - la page autonome /taxi accessible sans réservation de logement (mode 'standalone').
 *
 * Visuel aligné sur la maquette linkehoo_mes_s_jours (3 vues : formulaire,
 * confirmation, détails), flux réel côté backend : géocodage → véhicules
 * disponibles (prix calculé côté serveur) → création de la mission → suivi du
 * prix définitif et du paiement PawaPay.
 */

/** Date du jour (YYYY-MM-DD) dans le fuseau horaire local — défaut du formulaire. */
function localTodayIso(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

/**
 * Formate la distance d'une course en kilomètres (séparateur décimal
 * français), ou `null` si la distance est inconnue / nulle (trajet non
 * géocodé ou provider indisponible).
 */
function formatDistanceKm(meters: number | null | undefined): string | null {
  if (meters == null || !Number.isFinite(meters) || meters <= 0) return null;
  const km = meters / 1000;
  const value = km >= 10 ? Math.round(km) : Math.round(km * 10) / 10;
  return `${String(value).replace('.', ',')} km`;
}

/** Détecte un lien Google Maps (URL longue ou lien court maps.app.goo.gl). */
const MAP_LINK_RE = /https?:\/\/(www\.)?(google\.[^/\s]+\/maps|maps\.app\.goo\.gl|goo\.gl\/maps)/i;

function isMapLink(value: string): boolean {
  return MAP_LINK_RE.test(value.trim());
}

type ModalStep = 'form' | 'confirm' | 'details';

export type TaxiBookingMode = 'standalone' | 'with_reservation';

export interface TaxiBookingFlowProps {
  /** 'with_reservation' par défaut (rétrocompatibilité avec la modale séjour). */
  mode?: TaxiBookingMode;
  reservationId?: string | null;
  roomId?: string | null;
  stayTitle?: string;
  cityLabel?: string;
  defaultDestination?: string;
  defaultDate?: string;
  /** Mission existante pour cette réservation : ouverture directe sur les détails. */
  mission?: ClientMissionRow | null;
  /** Rafraîchir la liste des courses après création. */
  onMissionCreated?: (missionId: string) => void;
  /** Fermeture (utilisée par la modale ; optionnelle en page autonome). */
  onClose?: () => void;
}

function initialsOf(name: string): string {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p.charAt(0))
      .join('')
      .toUpperCase() || 'TX'
  );
}

function formatDateTimeLabel(value: string | null | undefined): string {
  if (!value) return '—';
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return '—';
  const date = dt.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
  const time = dt.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  return `${date} · ${time}`;
}

const MISSION_STATUS_LABEL: Record<string, string> = {
  pending: 'En attente de chauffeur',
  accepted: 'Chauffeur assigné',
  in_course: 'Course en cours',
  in_progress: 'Course en cours',
  completed: 'Course terminée',
  cancelled: 'Course annulée',
};

export default function TaxiBookingFlow({
  mode = 'with_reservation',
  reservationId = null,
  roomId = null,
  stayTitle = '',
  cityLabel = '',
  defaultDestination = '',
  defaultDate = '',
  mission = null,
  onMissionCreated,
  onClose,
}: TaxiBookingFlowProps) {
  const { market } = useMarket();
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const open = true;
  // Segment de marché réellement présent dans l'URL. Sur `/taxi` (racine), il
  // est absent : `market` y vaut le défaut « CI » et ne doit pas servir à
  // restreindre le géocodage ni le listing des chauffeurs.
  const marketSlug = marketSlugFromPath(location.pathname);
  const requestMarket = marketSlug ? market : null;

  const [step, setStep] = useState<ModalStep>(mission ? 'details' : 'form');
  const [client, setClient] = useState<ClientProfileData | null>(null);
  const [clientLoading, setClientLoading] = useState(false);

  // Configurer le getter de token d'authentification
  useEffect(() => {
    setAuthTokenGetter(() => getToken());
  }, [getToken]);

  // Formulaire trajet
  const [pickup, setPickup] = useState('');
  const [pickupCoords, setPickupCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [suggestions, setSuggestions] = useState<GeocodeResult[]>([]);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [pickupSearching, setPickupSearching] = useState(false);
  const [destination, setDestination] = useState(defaultDestination);
  const [destinationCoords, setDestinationCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [destinationSuggestions, setDestinationSuggestions] = useState<GeocodeResult[]>([]);
  const [destinationSuggestOpen, setDestinationSuggestOpen] = useState(false);
  const [destinationSearching, setDestinationSearching] = useState(false);
  // Résolution d'un lien Google Maps collé à la place d'une saisie d'adresse
  const [mapLinkBusy, setMapLinkBusy] = useState(false);
  const [mapLinkError, setMapLinkError] = useState<string | null>(null);
  // Date par défaut = aujourd'hui : sans cela `dateTimeIso` restait `null`
  // (champ date vide) et la recherche de véhicules n'était jamais déclenchée.
  const [date, setDate] = useState(() => defaultDate || localTodayIso());
  const [time, setTime] = useState('14:00');
  const [phone, setPhone] = useState('');

  // Date et heure combinées pour l'API
  const dateTimeIso = useMemo(() => {
    if (!date || !time) return null;
    const dt = new Date(`${date}T${time}:00`);
    if (Number.isNaN(dt.getTime())) return null;
    return dt.toISOString();
  }, [date, time]);

  // Véhicules
  const [vehicles, setVehicles] = useState<TaxiVehicle[]>([]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [vehiclesLoading, setVehiclesLoading] = useState(false);
  const [vehiclesError, setVehiclesError] = useState<string | null>(null);

  // Mission
  const [missionId, setMissionId] = useState<string | null>(mission?.id ?? null);
  const [missionVehicleId, setMissionVehicleId] = useState<string | null>(mission?.vehicle_id ?? null);
  const [detailVehicle, setDetailVehicle] = useState<{ photos?: string[]; brand?: string; model?: string; licensePlate?: string } | null>(null);
  const [summary, setSummary] = useState<TaxiMissionSummary | null>(null);
  const [confirmInfo, setConfirmInfo] = useState<{
    vehicleLabel: string;
    price: number;
    route: string;
    datetime: string;
    phone: string;
    /** Distance de la course (prise en charge → destination) en mètres. */
    tripDistanceMeters?: number | null;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [driverReplacedNotice, setDriverReplacedNotice] = useState<string | null>(null);
  const [photoIdx, setPhotoIdx] = useState(0);
  const openedRef = useRef(false);
  const sessionAttemptRef = useRef(0);
  const previousDriverIdRef = useRef<string | null | undefined>(undefined);

  const selectedVehicle = vehicles[selectedIdx] ?? null;
  const destinationLabel = [stayTitle, cityLabel].filter(Boolean).join(', ');

  // Profil client (téléphone pré-rempli et autorisation de créer la mission)
  useEffect(() => {
    if (!open || !isLoaded || !isSignedIn) {
      setClient(null);
      setClientLoading(false);
      return;
    }

    setClientLoading(true);
    let alive = true;
    apiClients
      .getMe()
      .then((c) => {
        if (!alive) return;
        setClient(c);
        setPhone((prev) => prev || c.telephone || '');
      })
      .catch((error) => {
        // Un compte sans profil client (401/403) peut quand même consulter les
        // véhicules ; seul le compte client est exigé pour réserver.
        if (!(error instanceof ApiError && (error.status === 401 || error.status === 403))) {
          console.error('Erreur lors du chargement du profil client:', error);
        }
        if (alive) setClient(null);
      })
      .finally(() => {
        if (alive) setClientLoading(false);
      });

    return () => { alive = false; };
  }, [open, isLoaded, isSignedIn]);

  // Réinitialisation à l'ouverture (une seule fois : le rafraîchissement de la
  // mission pendant la session ne doit pas faire sauter la vue de confirmation)
  useEffect(() => {
    if (!open) { openedRef.current = false; return; }
    if (openedRef.current) return;
    openedRef.current = true;
    setStep(mission ? 'details' : 'form');
    setMissionId(mission?.id ?? null);
    setMissionVehicleId(mission?.vehicle_id ?? null);
    setDetailVehicle(null);
    setSummary(null);
    setError(null);
    setDriverReplacedNotice(null);
    previousDriverIdRef.current = undefined;
    setPhotoIdx(0);
    sessionAttemptRef.current = 0;
    if (!mission) {
      setPickup('');
      setPickupCoords(null);
      setSuggestions([]);
      setMapLinkBusy(false);
      setMapLinkError(null);
      setDestination(defaultDestination);
      setDestinationCoords(null);
      setDestinationSuggestions([]);
      setDate(defaultDate || localTodayIso());
      setVehicles([]);
      setSelectedIdx(0);
      setConfirmInfo(null);
    }
  }, [open, mission, defaultDestination, defaultDate]);

  /**
   * Résout un lien Google Maps collé dans un champ de lieu : le backend en
   * extrait les coordonnées puis le nom du lieu (reverse geocoding ORS /
   * Google / Nominatim). Retourne `true` si la valeur est bien un lien
   * (résolution lancée), `false` sinon.
   */
  const resolveMapLinkIfNeeded = (raw: string, apply: (r: GeocodeResult) => void): boolean => {
    const v = raw.trim();
    if (!isMapLink(v)) return false;
    setMapLinkBusy(true);
    setMapLinkError(null);
    resolveMapLink(v)
      .then((r) => {
        if (r) {
          apply(r);
        } else {
          setMapLinkError('Lien Google Maps non reconnu. Dans Google Maps, utilize « Partager » → « Copier le lien », puis collez-le ici.');
        }
      })
      .catch(() => {
        setMapLinkError('Impossible de résoudre ce lien Google Maps. Vérifiez le lien ou saisissez l’adresse manuellement.');
      })
      .finally(() => setMapLinkBusy(false));
    return true;
  };

  // Géocodage de la prise en charge (suggestions)
  useEffect(() => {
    if (!open) return;
    const q = pickup.trim();
    // Un lien Google Maps collé est résolu à part (resolveMapLinkIfNeeded) :
    // chercher le texte de l'URL ne ramènerait que du bruit.
    if (q.length < 3 || isMapLink(q)) { setSuggestions([]); return; }
    let alive = true;
    const t = window.setTimeout(() => {
      setPickupSearching(true);
      // Sans segment de marché dans l'URL (/taxi), on n'impose aucun pays :
      // countrycodes='CI' ferait filtrer ORS sur la Côte d'Ivoire et écarterait
      // par exemple une adresse du Bénin.
      searchGeocode(q, requestMarket ?? undefined)
        .then((res) => {
          if (!alive) return;
          setSuggestions(res);
          // La simple saisie clavier doit suffire pour déclencher la recherche
          // de véhicules : on pré-sélectionne la meilleure suggestion (les
          // coordonnées ne sont écrasées que si elles sont encore nulles — un
          // clic sur une suggestion ou une nouvelle frappe garde la main).
          if (res.length > 0) {
            setPickupCoords((prev) => prev ?? { lat: res[0].lat, lng: res[0].lng });
          }
        })
        .catch(() => { if (alive) setSuggestions([]); })
        .finally(() => { if (alive) setPickupSearching(false); });
    }, 350);
    return () => { alive = false; window.clearTimeout(t); };
  }, [open, pickup, requestMarket]);

  // Géocodage de la destination en mode indépendant (suggestions)
  useEffect(() => {
    if (!open || mode !== 'standalone' || destinationCoords) {
      setDestinationSuggestions([]);
      return;
    }
    const q = destination.trim();
    if (q.length < 3 || isMapLink(q)) { setDestinationSuggestions([]); return; }
    let alive = true;
    const t = window.setTimeout(() => {
      setDestinationSearching(true);
      searchGeocode(q, requestMarket ?? undefined)
        .then((res) => { if (alive) setDestinationSuggestions(res); })
        .catch(() => { if (alive) setDestinationSuggestions([]); })
        .finally(() => { if (alive) setDestinationSearching(false); });
    }, 350);
    return () => { alive = false; window.clearTimeout(t); };
  }, [open, mode, destination, destinationCoords, requestMarket]);

  // Recherche des véhicules disponibles (prix calculé par le backend via OSRM).
  // Déclenchée dès que le trajet est complet ; la consultation du listing est
  // publique (aucun compte requis), seul le clientId — s'il est chargé — est
  // transmis pour préfixer la requête.
  useEffect(() => {
    if (!open || step !== 'form' || !pickupCoords || !dateTimeIso) return;
    if (mode === 'standalone' && !destination.trim()) return;

    let alive = true;
    const t = window.setTimeout(() => {
      setVehiclesLoading(true);
      setVehiclesError(null);
      getAvailableVehicles({
        clientId: client?.id,
        pickupTime: dateTimeIso,
        pickupLocation: pickup.trim(),
        destinationLocation: destination.trim(),
        pickupLat: pickupCoords.lat,
        pickupLng: pickupCoords.lng,
        destinationLat: destinationCoords?.lat ?? null,
        destinationLng: destinationCoords?.lng ?? null,
        roomId: mode === 'with_reservation' ? roomId : null,
        reservationId: mode === 'with_reservation' ? reservationId : null,
        market: requestMarket ?? undefined,
      })
        .then((res) => {
          if (!alive) return;
          const list = (res.vehicles ?? res.availableVehicles ?? (res.vehicle ? [res.vehicle] : [])) as TaxiVehicle[];
          if (!list.length) {
            setVehicles([]);
            setVehiclesError('Aucun véhicule disponible pour ce trajet à cette heure. Essayez un autre créneau.');
            return;
          }
          setVehicles(list);
          setSelectedIdx(0);
        })
        .catch(() => {
          if (!alive) return;
          setVehicles([]);
          setVehiclesError('Impossible de rechercher un véhicule. Vérifiez votre connexion et réessayez.');
        })
        .finally(() => { if (alive) setVehiclesLoading(false); });
    }, 400);
    return () => { alive = false; window.clearTimeout(t); };
  }, [open, step, pickupCoords, destinationCoords, dateTimeIso, pickup, destination, mode, roomId, reservationId, requestMarket, client?.id]);

  // Photos du véhicule réservé pour la vue "détails" (réouverture de la modale)
  useEffect(() => {
    if (!open || step !== 'details' || !missionVehicleId || !client) return;
    if (detailVehicle?.photos?.length) return;
    let alive = true;
    getTaxiVehicleDetail({ vehicleId: missionVehicleId, clientId: client.id, reservationId })
      .then((res) => { if (alive && res.vehicle) setDetailVehicle(res.vehicle); })
      .catch(() => { /* pas de photos : on garde l'icône de repli */ });
    return () => { alive = false; };
  }, [open, step, missionVehicleId, client, reservationId, detailVehicle?.photos?.length]);

  // Suivi de la mission (prix définitif + paiement) depuis la vue "détails"
  useEffect(() => {
    if (!open || step !== 'details' || !missionId) return;
    if (summary?.isPaid) return;

    let cancelled = false;
    let timer: number | undefined;

    const poll = async () => {
      try {
        const s = await getTaxiMissionSummary(missionId);
        if (cancelled) return;
        setSummary(s);
        const nextDriverId = s.driver?.id ?? null;
        if (previousDriverIdRef.current === undefined) {
          previousDriverIdRef.current = nextDriverId;
        } else if (
          nextDriverId &&
          previousDriverIdRef.current &&
          nextDriverId !== previousDriverIdRef.current
        ) {
          const driverName = s.driver?.name || 'Nouveau chauffeur';
          const vehicleDesc = s.vehicle
            ? `${[s.vehicle.brand, s.vehicle.model].filter(Boolean).join(' ')}${
                s.vehicle.licensePlate ? ` (${s.vehicle.licensePlate})` : ''
              }`.trim()
            : '';
          setDriverReplacedNotice(
            `Votre chauffeur a été remplacé : ${driverName}${vehicleDesc ? ` — ${vehicleDesc}` : ''}.`,
          );
          previousDriverIdRef.current = nextDriverId;
        } else if (nextDriverId) {
          previousDriverIdRef.current = nextDriverId;
        }
        if (s.status === 'cancelled' || s.isPaid) return;
        if (s.priceFinalized && s.canPay && !s.payment) {
          // Prix définitif connu : création (ou réutilisation) du checkout PawaPay.
          const now = Date.now();
          if (now - sessionAttemptRef.current > 15_000) {
            sessionAttemptRef.current = now;
            try {
              const res = await createTaxiMissionPaymentSession(missionId);
              if (cancelled) return;
              if (res.state === 'paid') {
                setSummary({ ...s, isPaid: true });
                return;
              }
              setSummary({ ...s, payment: res });
            } catch {
              // Retry au prochain tick.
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
  }, [open, step, missionId, summary?.isPaid]);

  const handleConfirm = async () => {
    setError(null);
    if (!isSignedIn) {
      // Redirection vers la page de connexion du marché. Sur `/taxi` (sans
      // segment de marché), `location.pathname.split('/')[1]` valait « taxi »
      // et menait à /taxi/login (aucune route → retour au landing).
      sessionStorage.setItem('taxiRedirect', '/taxi');
      navigate(`/${marketSlug ?? market.toLowerCase()}/login`, { replace: true });
      return;
    }
    if (clientLoading) { 
      setError('Votre profil client est en cours de chargement. Réessayez dans un instant.'); 
      return; 
    }
    if (!pickup.trim() || !destination.trim() || !date || !time) {
      setError('Veuillez renseigner tous les champs du trajet avant de confirmer.');
      return;
    }
    if (!pickupCoords) {
      setError('Sélectionnez une adresse de prise en charge dans les suggestions pour calculer le prix.');
      return;
    }
    if (!selectedVehicle) {
      setError('Choisissez un véhicule pour continuer.');
      return;
    }
    if (!phone.trim()) {
      setError('Indiquez le numéro de téléphone du chauffeur.');
      return;
    }
    if (!client) {
      sessionStorage.setItem('taxiRedirect', '/taxi');
      navigate('/inscription/client', { replace: true });
      return;
    }
    setSubmitting(true);
    try {
      const res = await createTaxiMission({
        clientId: client.id,
        vehicleId: selectedVehicle.id,
        pickupAddress: pickup.trim(),
        destinationAddress: destination.trim(),
        pickupTime: dateTimeIso ?? new Date().toISOString(),
        clientPhoneNumber: phone.trim(),
        // Le marché de la mission suit celui du chauffeur choisi (le backend
        // refuse toute mission dont le marché diffère de celui du chauffeur).
        market: selectedVehicle.market || market,
        pickupLat: pickupCoords.lat,
        pickupLng: pickupCoords.lng,
        destinationLat: destinationCoords?.lat ?? null,
        destinationLng: destinationCoords?.lng ?? null,
        roomId: mode === 'with_reservation' ? roomId : null,
        reservationId: mode === 'with_reservation' ? reservationId : null,
        mode,
      });
      setMissionId(res.missionId);
      setMissionVehicleId(res.vehicle.id ?? null);
      setSummary(null);
      setConfirmInfo({
        vehicleLabel: [res.vehicle.brand, res.vehicle.model].filter(Boolean).join(' '),
        price: res.estimatedPrice,
        route: `${pickup.trim()} → ${destination.trim()}`,
        datetime: `${date} · ${time}`,
        phone: phone.trim(),
        tripDistanceMeters: res.tripDistanceMeters ?? null,
      });
      setStep('confirm');
      onMissionCreated?.(res.missionId);
    } catch (err) {
      const isDriverBusy =
        err instanceof ApiError &&
        err.status === 409 &&
        (err.detail as { code?: string } | undefined)?.code === 'DRIVER_BUSY';
      if (isDriverBusy && client && pickupCoords) {
        try {
          const res = await getAvailableVehicles({
            clientId: client.id,
            pickupTime: dateTimeIso ?? new Date().toISOString(),
            pickupLocation: pickup.trim(),
            destinationLocation: destination.trim(),
            pickupLat: pickupCoords.lat,
            pickupLng: pickupCoords.lng,
            destinationLat: destinationCoords?.lat ?? null,
            destinationLng: destinationCoords?.lng ?? null,
            roomId: mode === 'with_reservation' ? roomId : null,
            reservationId: mode === 'with_reservation' ? reservationId : null,
            market: requestMarket ?? undefined,
          });
          const list = (
            (res.vehicles ?? res.availableVehicles ?? (res.vehicle ? [res.vehicle] : [])) as TaxiVehicle[]
          ).filter((v) => v.id !== selectedVehicle?.id);
          setVehicles(list);
          setSelectedIdx(0);
          setError(
            list.length > 0
              ? 'Ce chauffeur vient d’être pris. Voici les chauffeurs disponibles : choisissez-en un autre.'
              : 'Ce chauffeur vient d’être pris et aucun autre chauffeur n’est disponible pour le moment. Modifiez votre trajet ou réessayez dans un instant.',
          );
        } catch {
          setError(
            'Ce chauffeur n’est plus disponible. Impossible de recharger la liste des chauffeurs : réessayez dans un instant.',
          );
        }
        setSubmitting(false);
        return;
      }
      const detail = err instanceof Error && err.message ? err.message : '';
      setError(
        detail && !/failed to fetch|network/i.test(detail)
          ? `La réservation a échoué : ${detail}`
          : 'La réservation a échoué. Merci de réessayer.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handlePay = () => {
    const url = summary?.payment?.state === 'checkout' ? summary.payment.session.checkoutUrl : null;
    if (url) window.location.href = url;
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
      setSummary((prev) => prev ? { ...prev, status: 'cancelled', canPay: false, refund: res.refund ?? prev.refund } : prev);
      onMissionCreated?.(missionId);
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Annulation impossible.';
      setError(detail);
    } finally {
      setCancelling(false);
    }
  };

  const vehicleLabel = summary?.vehicle
    ? [summary.vehicle.brand, summary.vehicle.model].filter(Boolean).join(' ')
    : confirmInfo?.vehicleLabel
      || (selectedVehicle ? [selectedVehicle.brand, selectedVehicle.model].filter(Boolean).join(' ') : '')
      || (detailVehicle ? [detailVehicle.brand, detailVehicle.model].filter(Boolean).join(' ') : '')
      || 'Véhicule';
  const licensePlate = summary?.vehicle?.licensePlate || detailVehicle?.licensePlate || null;
  const price = summary?.priceFinalized
    ? summary.price
    : confirmInfo?.price
      ?? selectedVehicle?.estimatedPrice
      ?? null;
  const photos = detailVehicle?.photos?.length
    ? detailVehicle.photos.filter(Boolean)
    : (selectedVehicle?.photos?.filter(Boolean) ?? []);
  const isPaid = summary?.isPaid ?? false;
  const paymentReady = summary?.payment?.state === 'checkout';
  const canCancelMission = !!summary && ['pending', 'accepted'].includes(summary.status);
  const refundText = refundLabel(summary?.refund?.state);

  return (
    <div className="rounded-lg bg-light-surface-container-lowest border border-light-surface-variant shadow-xl">
      {/* En-tête */}
      <div className="flex items-center justify-between px-gutter-md sm:px-gutter-lg py-4 border-b border-light-surface-variant bg-light-surface rounded-t-lg">
        <div className="flex items-center gap-3 min-w-0">
          <span className="w-10 h-10 rounded-full bg-light-secondary-container text-light-secondary flex items-center justify-center shrink-0">
            <ClientIcon name="local_taxi" className="text-title-lg" />
          </span>
          <div className="min-w-0">
            <h2 id="taxi-modal-title" className="font-headline text-title-lg text-light-primary-container">
              {step === 'details' ? 'Détails du taxi' : 'Réserver un taxi'}
            </h2>
            <p className="text-body-sm text-light-on-surface-variant truncate">
              {mode === 'with_reservation'
                ? `Séjour ${destinationLabel || stayTitle}`
                : 'Course indépendante — sans réservation de logement'}
            </p>
          </div>
        </div>
        {onClose && (
          <button type="button" aria-label="Fermer la fenêtre" onClick={onClose} className="w-9 h-9 rounded-full flex items-center justify-center text-light-on-surface-variant hover:bg-light-surface-container-low transition-colors duration-state-change">
            <ClientIcon name="close" className="text-title-md" />
          </button>
        )}
      </div>

        {/* ---------- Vue formulaire ---------- */}
        {step === 'form' && (
          <form
            className="p-gutter-md sm:p-gutter-lg flex flex-col gap-5"
            onSubmit={(e) => { e.preventDefault(); void handleConfirm(); }}
          >
            {/* Étape 1 : véhicules */}
            <div className="flex flex-col gap-2.5">
              <span className="font-label text-label-lg text-light-primary-container">1. Choisissez votre véhicule</span>
              {vehiclesLoading ? (
                <p className="text-body-sm text-light-on-surface-variant py-4 text-center" role="status">
                  Recherche des véhicules disponibles…
                </p>
              ) : vehicles.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {vehicles.map((v, i) => {
                    const active = i === selectedIdx;
                    const label = [v.brand, v.model].filter(Boolean).join(' ') || 'Véhicule';
                    const tripKm = formatDistanceKm(v.tripDistanceMeters ?? v.pricing?.tripDistanceMeters);
                    return (
                      <button
                        key={v.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setSelectedIdx(i)}
                        className={`text-left rounded-md p-2.5 flex flex-col gap-2 transition-colors duration-state-change ${active ? 'border-2 border-light-secondary bg-light-secondary-container/25' : 'border border-light-surface-variant bg-light-surface-container-lowest hover:bg-light-surface-container-low'}`}
                      >
                        <div className="w-full h-24 rounded-sm overflow-hidden bg-light-surface flex items-center justify-center">
                          {v.photos?.[0]
                            ? <img src={v.photos[0]} alt={label} className="w-full h-full object-cover" />
                            : <ClientIcon name="local_taxi" className="text-[32px] text-light-secondary" />}
                        </div>
                        <div className="flex flex-col gap-0.5">
                          <span className="font-headline text-title-sm text-light-on-surface truncate">{label}</span>
                          <span className="text-body-sm text-light-on-surface-variant truncate">{v.driverName || 'Chauffeur vérifié'}</span>
                          {tripKm && (
                            <span className="inline-flex items-center gap-1 text-body-sm text-light-on-surface-variant tabular-nums">
                              <ClientIcon name="route" className="text-label-md shrink-0" />
                              Course d’environ {tripKm}
                            </span>
                          )}
                          <span className={`font-label text-label-md tabular-nums pt-0.5 ${active ? 'text-light-secondary' : 'text-light-primary-container'}`}>
                            {v.estimatedPrice != null ? `${formatPrice(v.estimatedPrice)} FCFA` : 'Prix au trajet'}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="text-body-sm text-light-on-surface-variant py-3 px-3 rounded-md bg-light-surface-container-low border border-light-surface-variant" role="status">
                  {vehiclesError ?? 'Renseignez la prise en charge et l’heure pour voir les véhicules disponibles.'}
                </p>
              )}
              {vehiclesError && vehicles.length > 0 && (
                <p className="text-body-sm text-light-error" role="alert">{vehiclesError}</p>
              )}
            </div>

            {/* Étape 2 : trajet */}
            <div className="flex flex-col gap-3">
              <span className="font-label text-label-lg text-light-primary-container">2. Détails du trajet</span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex flex-col gap-1 relative">
                  <span className="font-label text-label-md text-light-on-surface-variant">Lieu de prise en charge</span>
                  <div className="flex items-center gap-2 px-3 py-2.5 rounded-md bg-light-surface border border-light-surface-variant">
                    <ClientIcon name="my_location" className="text-title-sm text-light-secondary shrink-0" />
                    <input
                      type="text"
                      value={pickup}
                      onChange={(e) => {
                        const v = e.target.value;
                        setPickup(v);
                        setPickupCoords(null);
                        if (!resolveMapLinkIfNeeded(v, (r) => {
                          setPickup(r.label);
                          setPickupCoords({ lat: r.lat, lng: r.lng });
                          setSuggestions([]);
                          setSuggestOpen(false);
                        })) {
                          setSuggestions([]);
                        }
                      }}
                      onFocus={() => setSuggestOpen(true)}
                      placeholder="Adresse ou point de départ (ou collez un lien Google Maps)"
                      className="w-full border-0 p-0 bg-transparent text-body-sm text-light-on-surface focus:ring-0"
                    />
                    {pickupSearching && <ClientIcon name="progress_activity" className="text-title-sm text-light-on-surface-variant animate-spin" />}
                  </div>
                  {suggestOpen && suggestions.length > 0 && (
                    <ul className="absolute left-0 right-0 top-full mt-1 z-10 rounded-md bg-light-surface-container-lowest border border-light-surface-variant shadow-xl overflow-hidden">
                      {suggestions.map((s) => (
                        <li key={`${s.lat}-${s.lng}-${s.label}`}>
                          <button
                            type="button"
                            className="block w-full text-left px-3 py-2 text-body-sm text-light-on-surface hover:bg-light-surface-container-low"
                            onClick={() => {
                              setPickup(s.label);
                              setPickupCoords({ lat: s.lat, lng: s.lng });
                              setSuggestOpen(false);
                              setSuggestions([]);
                            }}
                          >
                            {s.label}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </label>

                <label className="flex flex-col gap-1 relative">
                  <span className="font-label text-label-md text-light-on-surface-variant">Destination</span>
                  <div className="flex items-center gap-2 px-3 py-2.5 rounded-md bg-light-surface border border-light-surface-variant">
                    <ClientIcon name="location_on" className="text-title-sm text-light-primary-container shrink-0" />
                    <input
                      type="text"
                      value={destination}
                      onChange={(e) => {
                        const v = e.target.value;
                        setDestination(v);
                        setDestinationCoords(null);
                        if (!resolveMapLinkIfNeeded(v, (r) => {
                          setDestination(r.label);
                          setDestinationCoords({ lat: r.lat, lng: r.lng });
                          setDestinationSuggestions([]);
                          setDestinationSuggestOpen(false);
                        })) {
                          setDestinationSuggestions([]);
                        }
                      }}
                      onFocus={() => mode === 'standalone' && setDestinationSuggestOpen(true)}
                      placeholder="Adresse de destination (ou lien Google Maps)"
                      className="w-full border-0 p-0 bg-transparent text-body-sm text-light-on-surface focus:ring-0"
                    />
                    {destinationSearching && <ClientIcon name="progress_activity" className="text-title-sm text-light-on-surface-variant animate-spin" />}
                  </div>
                  {mode === 'standalone' && destinationSuggestOpen && destinationSuggestions.length > 0 && (
                    <ul className="absolute left-0 right-0 top-full mt-1 z-10 rounded-md bg-light-surface-container-lowest border border-light-surface-variant shadow-xl overflow-hidden">
                      {destinationSuggestions.map((s) => (
                        <li key={`${s.lat}-${s.lng}-${s.label}`}>
                          <button
                            type="button"
                            className="block w-full text-left px-3 py-2 text-body-sm text-light-on-surface hover:bg-light-surface-container-low"
                            onClick={() => {
                              setDestination(s.label);
                              setDestinationCoords({ lat: s.lat, lng: s.lng });
                              setDestinationSuggestOpen(false);
                              setDestinationSuggestions([]);
                            }}
                          >
                            {s.label}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </label>

                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-md text-light-on-surface-variant">Date de prise en charge</span>
                  <div className="flex items-center gap-2 px-3 py-2.5 rounded-md bg-light-surface border border-light-surface-variant">
                    <ClientIcon name="calendar_today" className="text-title-sm text-light-primary-container shrink-0" />
                    <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-full border-0 p-0 bg-transparent text-body-sm text-light-on-surface focus:ring-0" />
                  </div>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-md text-light-on-surface-variant">Heure de prise en charge</span>
                  <div className="flex items-center gap-2 px-3 py-2.5 rounded-md bg-light-surface border border-light-surface-variant">
                    <ClientIcon name="schedule" className="text-title-sm text-light-primary-container shrink-0" />
                    <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className="w-full border-0 p-0 bg-transparent text-body-sm text-light-on-surface focus:ring-0" />
                  </div>
                </label>
              </div>

              {(mapLinkBusy || mapLinkError) && (
                <p
                  className={mapLinkError ? 'text-body-sm text-light-error' : 'text-body-sm text-light-on-surface-variant'}
                  role={mapLinkError ? 'alert' : 'status'}
                >
                  {mapLinkBusy ? 'Résolution du lien Google Maps…' : mapLinkError}
                </p>
              )}

              <label className="flex flex-col gap-1">
                <span className="font-label text-label-md text-light-on-surface-variant">Numéro de téléphone</span>
                <div className="flex items-center gap-2 px-3 py-2.5 rounded-md bg-light-surface border border-light-surface-variant">
                  <ClientIcon name="call" className="text-title-sm text-light-secondary shrink-0" />
                  <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+229 00 00 00 00" className="w-full border-0 p-0 bg-transparent text-body-sm text-light-on-surface focus:ring-0" />
                </div>
              </label>
            </div>

            {error && <p className="text-body-sm text-light-error font-medium" role="alert">{error}</p>}

            {/* Résumé + CTA */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-md bg-light-surface-container-low border border-light-surface-variant">
              <div className="flex flex-col gap-0.5">
                <span className="text-body-sm text-light-on-surface-variant">
                  Total estimé · <strong className="text-light-on-surface font-medium">{vehicleLabel}</strong>
                </span>
                <span className="font-headline text-headline-sm text-light-primary-container tabular-nums">
                  {price != null ? `${formatPrice(price)} FCFA` : '—'}
                </span>
              </div>
              <button
                type="submit"
                disabled={submitting || clientLoading}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-full bg-light-secondary text-light-on-secondary font-label text-label-lg hover:opacity-95 transition-colors duration-state-change disabled:opacity-60"
              >
                <ClientIcon name="check_circle" className="text-title-sm" />
                <span>{submitting ? 'Réservation…' : 'Confirmer la réservation'}</span>
              </button>
            </div>
          </form>
        )}

        {/* ---------- Vue confirmation ---------- */}
        {step === 'confirm' && confirmInfo && (
          <div className="p-gutter-md sm:p-gutter-lg flex flex-col items-center text-center gap-4">
            <span className="w-14 h-14 rounded-full bg-light-success-container text-light-on-success-container flex items-center justify-center">
              <ClientIcon name="check_circle" className="text-headline-md" />
            </span>
            <div className="flex flex-col gap-1">
              <h3 className="font-headline text-title-lg text-light-primary-container">Taxi réservé avec succès</h3>
              <p className="text-body-sm text-light-on-surface-variant text-pretty">
                Votre chauffeur vous contactera au numéro indiqué avant la prise en charge.
              </p>
            </div>
            <div className="w-full rounded-md bg-light-surface p-4 border border-light-surface-variant text-left flex flex-col gap-2 text-body-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="text-light-on-surface-variant">Véhicule</span>
                <span className="font-label text-label-md text-light-on-surface">{confirmInfo.vehicleLabel}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-light-on-surface-variant">Trajet</span>
                <span className="font-label text-label-md text-light-on-surface text-right break-all">{confirmInfo.route}</span>
              </div>
              {formatDistanceKm(confirmInfo.tripDistanceMeters) && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-light-on-surface-variant">Distance</span>
                  <span className="font-label text-label-md text-light-on-surface tabular-nums">≈ {formatDistanceKm(confirmInfo.tripDistanceMeters)}</span>
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <span className="text-light-on-surface-variant">Date et heure</span>
                <span className="font-label text-label-md text-light-on-surface tabular-nums">{confirmInfo.datetime}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-light-on-surface-variant">Téléphone</span>
                <span className="font-label text-label-md text-light-on-surface tabular-nums">{confirmInfo.phone}</span>
              </div>
              <div className="flex items-center justify-between gap-2 pt-2 border-t border-light-surface-variant">
                <span className="font-label text-label-md text-light-primary-container">Prix estimé</span>
                <span className="font-headline text-title-md text-light-secondary tabular-nums">{formatPrice(confirmInfo.price)} FCFA</span>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => setStep('details')}
                className="px-5 py-2.5 rounded-full border border-light-outline-variant bg-light-surface-container-lowest text-light-primary-container font-label text-label-lg hover:bg-light-surface-container-low transition-colors duration-state-change"
              >
                Voir les détails du taxi
              </button>
              {onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  className="px-6 py-2.5 rounded-full bg-light-primary-container text-light-on-primary font-label text-label-lg hover:opacity-95 transition-colors duration-state-change"
                >
                  Terminer
                </button>
              )}
            </div>
          </div>
        )}

        {/* ---------- Vue détails ---------- */}
        {step === 'details' && missionId && (
          <div className="p-gutter-md sm:p-gutter-lg flex flex-col gap-4">
            {error && <p className="text-body-sm text-light-error font-medium" role="alert">{error}</p>}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full font-label text-label-md ${
                  isPaid || summary?.status === 'completed'
                    ? 'bg-light-success-container text-light-on-success-container'
                    : summary?.status === 'cancelled'
                      ? 'bg-light-error-container text-light-on-error-container'
                      : 'bg-light-secondary-container text-light-on-secondary-container'
                }`}
              >
                <ClientIcon name={isPaid || summary?.status === 'completed' ? 'check_circle' : summary?.status === 'cancelled' ? 'cancel' : 'pending'} className="text-title-sm" />
                <span>
                  {summary
                    ? isPaid
                      ? 'Course réglée'
                      : MISSION_STATUS_LABEL[summary.status] ?? 'Course réservée'
                    : 'Chargement…'}
                </span>
              </span>
              <span className="font-mono text-label-md text-light-on-surface-variant tabular-nums truncate">
                Réf. #{missionId.slice(0, 8).toUpperCase()}
              </span>
            </div>

            {/* Carte véhicule + galerie */}
            <div className="p-3.5 rounded-md bg-light-surface border border-light-surface-variant flex flex-col gap-3">
              {photos.length > 0 ? (
                <>
                  <div className="relative w-full h-44 sm:h-52 rounded-sm overflow-hidden bg-light-surface-container-low">
                    <img src={photos[Math.min(photoIdx, photos.length - 1)]} alt={`Photo du véhicule ${vehicleLabel}`} className="w-full h-full object-cover" />
                    <span className="absolute bottom-2.5 left-2.5 px-2.5 py-1 rounded-full bg-light-primary/80 text-light-on-primary font-label text-label-md tabular-nums">
                      {Math.min(photoIdx, photos.length - 1) + 1} / {photos.length}
                    </span>
                    <div className="absolute inset-y-0 right-2.5 flex items-center gap-1.5">
                      <button type="button" aria-label="Photo précédente" onClick={() => setPhotoIdx((i) => (i - 1 + photos.length) % photos.length)} className="w-8 h-8 rounded-full bg-light-surface-container-lowest/90 text-light-primary-container hover:bg-light-surface-container-lowest flex items-center justify-center shadow-sm">
                        <ClientIcon name="chevron_left" className="text-title-sm" />
                      </button>
                      <button type="button" aria-label="Photo suivante" onClick={() => setPhotoIdx((i) => (i + 1) % photos.length)} className="w-8 h-8 rounded-full bg-light-surface-container-lowest/90 text-light-primary-container hover:bg-light-surface-container-lowest flex items-center justify-center shadow-sm">
                        <ClientIcon name="chevron_right" className="text-title-sm" />
                      </button>
                    </div>
                  </div>
                  {photos.length > 1 && (
                    <div className="grid grid-cols-3 gap-2">
                      {photos.slice(0, 3).map((p, i) => (
                        <button
                          key={p + i}
                          type="button"
                          aria-label={`Photo ${i + 1}`}
                          aria-pressed={i === photoIdx}
                          onClick={() => setPhotoIdx(i)}
                          className={`rounded-sm overflow-hidden h-14 sm:h-16 bg-light-surface-container-low transition-opacity ${i === photoIdx ? 'border-2 border-light-secondary' : 'border border-light-surface-variant opacity-75 hover:opacity-100'}`}
                        >
                          <img src={p} alt="" className="w-full h-full object-cover" />
                        </button>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <div className="w-full h-32 rounded-sm bg-light-surface-container-low flex items-center justify-center">
                  <ClientIcon name="local_taxi" className="text-[40px] text-light-secondary" />
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1 border-t border-light-surface-variant">
                <div className="flex flex-col gap-0.5">
                  <h3 className="font-headline text-title-md text-light-primary-container">{vehicleLabel}</h3>
                  {licensePlate && (
                    <p className="text-body-sm text-light-on-surface-variant">
                      Chauffeur vérifié
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {licensePlate && (
                    <span className="px-2.5 py-0.5 rounded-sm bg-light-surface-container-low border border-light-surface-variant font-mono text-label-md text-light-on-surface">
                      {licensePlate}
                    </span>
                  )}
                  <span className="font-headline text-title-sm text-light-secondary tabular-nums">
                    {price != null ? `${formatPrice(price)} FCFA` : '—'}
                  </span>
                </div>
              </div>
            </div>

            {/* Chauffeur assigné */}
            {summary?.driver && (
              <div className="flex items-center justify-between gap-3 p-3.5 rounded-md bg-light-surface-container-low border border-light-surface-variant">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-10 h-10 rounded-full bg-light-primary-container text-light-on-primary font-headline text-title-sm flex items-center justify-center shrink-0">
                    {initialsOf(summary.driver.name)}
                  </span>
                  <div className="flex flex-col min-w-0">
                    <span className="font-headline text-title-sm text-light-on-surface truncate">{summary.driver.name}</span>
                    <span className="text-body-sm text-light-on-surface-variant truncate">
                      {MISSION_STATUS_LABEL[summary.status] ?? 'Chauffeur vérifié'}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {summary?.status === 'pending' && !summary.driver && (
              <p className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-md bg-light-surface-container-low border border-light-surface-variant text-body-sm text-light-on-surface-variant" role="status">
                <ClientIcon name="progress_activity" className="text-title-sm animate-spin" />
                Votre chauffeur n’est plus disponible. Nous recherchons un autre chauffeur…
              </p>
            )}

            {driverReplacedNotice && (
              <p className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-md bg-light-success-container text-light-on-success-container text-body-sm" role="status">
                <ClientIcon name="check_circle" className="text-title-sm" />
                {driverReplacedNotice}
              </p>
            )}

            {/* Résumé du trajet */}
            <div className="rounded-md bg-light-surface p-4 border border-light-surface-variant flex flex-col gap-2.5 text-body-sm">
              <div className="flex items-start justify-between gap-3">
                <span className="text-light-on-surface-variant shrink-0">Prise en charge</span>
                <span className="font-label text-label-md text-light-on-surface text-right break-all">
                  {summary?.pickupAddress || pickup || '—'}
                </span>
              </div>
              <div className="flex items-start justify-between gap-3">
                <span className="text-light-on-surface-variant shrink-0">Destination</span>
                <span className="font-label text-label-md text-light-on-surface text-right break-all">
                  {summary?.destinationAddress || destination}
                </span>
              </div>
              {(() => {
                const km = formatDistanceKm(summary?.tripDistanceMeters);
                return km ? (
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-light-on-surface-variant shrink-0">Distance</span>
                    <span className="font-label text-label-md text-light-on-surface tabular-nums">≈ {km}</span>
                  </div>
                ) : null;
              })()}
              <div className="flex items-center justify-between gap-3">
                <span className="text-light-on-surface-variant shrink-0">Date et heure</span>
                <span className="font-label text-label-md text-light-on-surface tabular-nums">
                  {dateTimeIso ? formatDateTimeLabel(dateTimeIso) : formatDateTimeLabel(summary?.createdAt)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-light-on-surface-variant shrink-0">Téléphone client</span>
                <span className="font-label text-label-md text-light-on-surface tabular-nums">{summary?.clientPhoneNumber || phone || client?.telephone || '—'}</span>
              </div>
              <div className="flex items-center justify-between gap-3 pt-2 border-t border-light-surface-variant">
                <span className="font-label text-label-md text-light-primary-container">
                  {summary?.priceFinalized ? 'Prix définitif' : 'Prix estimé'}
                </span>
                <span className="font-headline text-title-md text-light-secondary tabular-nums">
                  {price != null ? `${formatPrice(price)} FCFA` : '—'}
                </span>
              </div>
            </div>

            {/* Paiement */}
            {isPaid && summary?.status !== 'cancelled' ? (
              <p className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-md bg-light-success-container text-light-on-success-container text-body-sm" role="status">
                <ClientIcon name="verified" className="text-title-sm" />
                Course réglée. Merci !
              </p>
            ) : paymentReady ? (
              <button
                type="button"
                onClick={handlePay}
                className="w-full inline-flex items-center justify-center gap-2 px-6 py-3 rounded-full bg-light-secondary text-light-on-secondary font-label text-label-lg hover:opacity-95 transition-colors duration-state-change"
              >
                <ClientIcon name="credit_card" className="text-title-sm" />
                <span>Payer {price != null ? `${formatPrice(price)} FCFA` : 'la course'}</span>
              </button>
            ) : summary?.status === 'cancelled' ? (
              <div className="flex flex-col gap-2">
                <p className="text-body-sm text-light-error font-medium" role="alert">Cette course a été annulée.</p>
                {refundText && (
                  <p className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-md bg-light-surface-container-low border border-light-surface-variant text-body-sm text-light-on-surface-variant" role="status">
                    <ClientIcon name="payments" className="text-title-sm" />
                    {refundText}
                  </p>
                )}
              </div>
            ) : (
              <p className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-md bg-light-surface-container-low border border-light-surface-variant text-body-sm text-light-on-surface-variant" role="status">
                <ClientIcon name="progress_activity" className="text-title-sm animate-spin" />
                {summary?.priceFinalized
                  ? 'Prix définitif confirmé, préparation du paiement…'
                  : 'En attente de l’acceptation du chauffeur : le prix définitif sera calculé à sa prise en charge.'}
              </p>
            )}

            {canCancelMission && (
              <button
                type="button"
                onClick={() => void handleCancelMission()}
                disabled={cancelling}
                className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full border border-light-error/30 bg-light-surface-container-lowest text-light-error font-label text-label-md hover:bg-light-error-container/20 transition-colors duration-state-change disabled:opacity-50"
              >
                <ClientIcon name="cancel" className="text-title-sm" />
                <span>{cancelling ? 'Annulation…' : 'Annuler la course'}</span>
              </button>
            )}

            {/* Actions */}
            <div className="flex flex-col-reverse sm:flex-row items-center justify-between gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => { setSummary(null); setStep('form'); }}
                disabled={isPaid || summary?.status === 'cancelled' || summary?.status === 'in_progress'}
                className="w-full sm:w-auto px-5 py-2.5 rounded-full border border-light-outline-variant bg-light-surface-container-lowest text-light-primary-container font-label text-label-md hover:bg-light-surface-container-low transition-colors duration-state-change disabled:opacity-50"
              >
                Modifier la réservation
              </button>
              {onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  className="w-full sm:w-auto px-6 py-2.5 rounded-full bg-light-primary-container text-light-on-primary font-label text-label-lg hover:opacity-95 transition-colors duration-state-change"
                >
                  Fermer
                </button>
              )}
            </div>
          </div>
        )}
    </div>
  );
}
