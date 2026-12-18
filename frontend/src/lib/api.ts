import type { MarketCode } from '../config/markets';
import i18n from '../i18n/config';

import type { DureeUnite } from './duration';

/**
 * Les contenus traduits sont servis par l'API selon `?lang=`. La langue fait
 * aussi partie de la clé de cache : sans ça, un visiteur anglophone recevrait
 * le français mis en cache par un autre visiteur.
 */
export function withLang(path: string): string {
  const lang = i18n.language?.split('-')[0];
  if (lang !== 'en' && lang !== 'es') return path;
  return `${path}${path.includes('?') ? '&' : '?'}lang=${lang}`;
}

export const API_BASE = '/api';

/**
 * Normalise les URLs média renvoyées par l'API.
 * En dev, le backend peut retourner `http://localhost:3001/api/media/...`
 * (origine différente du front Vite), ce qui est bloqué par la CSP et ne passe
 * pas par le proxy. On réécrit vers un chemin relatif `/api/media/...`.
 */
export function resolveMediaUrl(url?: string | null): string {
  if (!url) return '';
  try {
    const parsed = new URL(url, window.location.origin);
    if (parsed.pathname.startsWith('/api/media/')) {
      return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    }
  } catch {
    // URL relative ou invalide : on la conserve telle quelle.
  }
  return url;
}

function normalizeMediaUrls<T>(value: T): T {
  if (typeof value === 'string') return resolveMediaUrl(value) as T;
  if (Array.isArray(value)) return value.map((item) => normalizeMediaUrls(item)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = normalizeMediaUrls(v);
    }
    return out as T;
  }
  return value;
}

export const REQUEST_TIMEOUT_MS = 15_000;

/** Attente maximale du jeton Clerk avant de requêter sans lui : un appel
   dont le getter ne résout jamais (clerk-js absent, hors-ligne) ne doit
   jamais bloquer une requête — surtout pas un GET public de la home. */
export const AUTH_TOKEN_WAIT_MS = 4_000;

let authTokenGetter: (() => Promise<string | null>) | null = null;

export function setAuthTokenGetter(getter: () => Promise<string | null>) {
  authTokenGetter = getter;
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ms);
      }),
    ]);
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Jeton courant, borné : jamais d'attente indéfinie (voir AUTH_TOKEN_WAIT_MS). */
async function resolveAuthToken(): Promise<string | null> {
  if (!authTokenGetter) return null;
  return withTimeout(authTokenGetter(), AUTH_TOKEN_WAIT_MS);
}

// ── Cache public (GET) ──
// Déduplication des appels en vol + TTL : les 4 sections de la home qui
// demandent les mêmes bannières/salles ne déclenchent qu'une seule requête
// réseau, et un retour sur l'accueil ne re-télécharge rien pendant `ttl`.
//
// Règles :
// - ne mettre en cache QUE des endpoints publics (réponses identiques pour
//   tous les utilisateurs) ;
// - ne JAMAIS muter le tableau/objet résolu : il est partagé entre tous les
//   consommateurs (toujours .map()/.filter(), jamais .sort() sur place) ;
// - toute écriture appelle clearApiCache() via request()/adminRequest().
const PUBLIC_CACHE_TTL_MS = 60_000;
const publicCache = new Map<string, { expires: number; promise: Promise<unknown> }>();

export function clearApiCache(): void {
  publicCache.clear();
}

/**
 * Promesses lancées avant le bundle JS (script inline de `index.html`) : le
 * navigateur a commencé à télécharger les données de l'accueil pendant que
 * React se téléchargeait. `cachedGet()` les consomme au lieu de rejouer les
 * requêtes — la clé stockée par le HTML est `/api${path}`.
 * Entrée retirée à la lecture : jamais de promesse orpheline.
 */
function takePrefetched<T>(path: string): Promise<T> | null {
  const store = (globalThis as { __LINKHOO_PREFETCH__?: Map<string, Promise<unknown>> })
    .__LINKHOO_PREFETCH__;
  if (typeof store?.get !== 'function') return null;
  const key = `${API_BASE}${path}`;
  const promise = store.get(key);
  if (!promise) return null;
  // Une promesse ne se consomme qu'une fois : les appels suivants repasseront
  // par le cache mémoire de `cachedGet()`.
  store.delete(key);
  return promise as Promise<T>;
}

export async function cachedGet<T>(path: string, ttlMs = PUBLIC_CACHE_TTL_MS): Promise<T> {
  const now = Date.now();
  const hit = publicCache.get(path);
  if (hit && hit.expires > now) return hit.promise as Promise<T>;

  // Balayage des entrées expirées : sans lui, chaque combinaison de filtres
  // de recherche crée une clé unique qui resterait en mémoire jusqu'à une
  // mutation globale (clearApiCache).
  if (publicCache.size > 0) {
    for (const [key, entry] of publicCache) {
      if (entry.expires <= now) publicCache.delete(key);
    }
  }

  // Requêtes de l'accueil lancées dès l'analyse du HTML (voir index.html) :
  // elles sont déjà en vol avant même que le bundle React ne s'exécute. On
  // récupère la promesse au lieu d'en démarrer une seconde ; en cas d'échec
  // on retombe simplement sur la requête classique.
  const preloaded = takePrefetched<T>(path);

  // `cache: 'no-cache'` force une revalidation conditionnelle (304) auprès du
  // serveur : après une mutation qui a purgé ce cache mémoire, la réponse
  // serveur fraîche doit être visible immédiatement — le cache HTTP du
  // navigateur ne doit jamais nous servir une version périmée.
  const promise = (preloaded
    ? preloaded.catch(() => request<T>(path, { cache: 'no-cache', public: true }))
    : request<T>(path, { cache: 'no-cache', public: true })
  )
    .then((data) => normalizeMediaUrls(data))
    .catch((err) => {
      // Une erreur n'est jamais mise en cache : le prochain appel réessaiera.
      publicCache.delete(path);
      throw err;
    });
  publicCache.set(path, { expires: now + ttlMs, promise });
  return promise;
}

/**
 * Lit une réponse JSON en tolérant un corps vide : `res.json()` lève
 * « Unexpected end of JSON input » sur une 204 ou une réponse sans corps.
 */
export async function parseJsonBody<T>(res: Response): Promise<T> {
  if (res.status === 204 || res.status === 205) return undefined as T;
  const text = await res.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

/** Options étendues : `public` marque un GET d'endpoint public. */
export interface RequestOptions extends RequestInit {
  /** GET public : ni attente ni envoi du jeton. Nécessaire pour que le
      service worker puisse intercepter et mettre en cache ces requêtes
      (il refuse toute requête portant `Authorization`). */
  public?: boolean;
}

/**
 * Erreur HTTP porteuse du statut : `instanceof Error` reste vrai pour tous
 * les appelants, et la file offline s'en sert pour distinguer un échec
 * définitif (4xx hors 408/429 → l'élément est retiré de la file) d'une
 * erreur transitoire (réseau, timeout, 5xx → nouvelle tentative).
 */
export class ApiError extends Error {
  readonly status: number;
  /** Détail serveur du refus (ex. `status: 'declined' | 'pending'` d'un
      paiement) — seul moyen de distinguer un refus d'un retard. */
  readonly detail: unknown;

  constructor(message: string, status: number, detail?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
  }
}

export async function request<T>(path: string, options?: RequestOptions): Promise<T> {
  const { public: isPublic, headers: extraHeaders, ...rest } = options ?? {};
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(extraHeaders as Record<string, string> | undefined),
  };

  // Marqueur lu par le service worker : seuls les GET portant ce header peuvent
  // être mis en cache. Sans lui, aucune réponse utilisateur ne doit être
  // persistée (la clé du Cache API est l'URL, pas l'en-tête Authorization).
  if (isPublic) headers['X-Public-Api'] = '1';

  if (!isPublic) {
    const token = await resolveAuthToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...rest,
    headers,
    signal: rest.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  }).catch((e: unknown) => {
    if (e instanceof Error && e.name === 'TimeoutError') {
      throw new Error(i18n.t('api.timeout'));
    }
    throw e;
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(
      body.error || i18n.t('api.error', { status: res.status }),
      res.status,
      body,
    );
  }
  // Toute mutation invalide le cache public : une création/édition ne doit
  // jamais être masquée par une réponse mise en cache 60 s plus tôt.
  if ((rest.method ?? 'GET').toUpperCase() !== 'GET') {
    clearApiCache();
  }
  return normalizeMediaUrls(await parseJsonBody<T>(res));
}

// ── Rooms ──
export interface GerantInfo {
  nom: string;
  prenom: string;
  phone: string | null;
  is_verified: boolean;
  is_premium: boolean;
  /** Date d'expiration de l'abonnement : requise pour calculer l'activité
      du badge (`isPremiumActive`) — sans elle, un premium expiré reste « actif ». */
  premium_expires_at?: string | null;
  /** Date d'inscription du gérant, affichée « Membre depuis … ». */
  created_at?: string | null;
  /** Ancienneté calculée côté backend (mois), pour la fiche chambre. */
  experience_months?: number | null;
  /** Vrai si le profil est vérifié (badge « Superhôte » de la fiche). */
  is_superhost?: boolean;
}

export interface RoomData {
  id: string;
  title: string;
  subtitle: string;
  info: string;
  price: string;
  price_num: number;
  price_unit: string;
  img: string;
  alt: string;
  images: string[];
  description: string;
  capacity?: string;
  category: string;
  market: MarketCode;
  pays: string;
  ville: string;
  quartier: string;
  /** Lien Google Maps du logement (facultatif). */
  maps_url?: string | null;
  chambres: number;
  douches: number;
  disponible: boolean;
  date_dispo: string;
  conditions: string;
  gerant_id?: string;
  /**
   * Contact partenaire rattaché à l'annonce. Présent uniquement sur `/rooms/mine`
   * (espace du gérant principal) ; le numéro n'est jamais exposé ici.
   */
  partner_id?: string | null;
  gerant?: GerantInfo;
  /** Position boostée par l'abonnement du gérant (quota 1 sur 3 en recherche). */
  gerant_premium?: boolean;
  /** Gérant vérifié : sert au classement premium → vérifié → non vérifié. */
  gerant_verified?: boolean;
  is_popular?: boolean;
  promo_group?: string | null;
  promo_start?: string | null;
  promo_end?: string | null;
  /** Fenêtre de séjour (nuits) à laquelle la réduction s'applique. */
  promo_min_nights?: number | null;
  promo_max_nights?: number | null;
  /** Titre de la catégorie, joint par le backend pour la fiche chambre. */
  category_title?: string | null;
  /** Popularité calculée depuis `is_popular` (badge « coup de cœur »). */
  is_guest_favourite?: boolean;
  /** Taux de réponse calculé côté backend sur les demandes reçues. */
  host_response_rate?: number | null;
  host_response_answered?: number;
  host_response_total?: number;
  /** Libellé de chaque photo (URL → type de pièce), saisi par le gérant. */
  image_labels?: Record<string, string> | null;
  /** Clés du catalogue EQUIPMENT_KEYS cochées pour cette annonce. */
  equipments?: string[] | null;
  /** Clé du catalogue RESTAURATION_KEYS. */
  restauration?: string | null;
}

/** Groupe de logements d'un marché (catalogue limité par marché). */
export interface MarketRoomGroup {
  market: MarketCode;
  rooms: RoomData[];
}

/** Chambre favorite : données de la chambre + date d'ajout au favori. */
export interface FavoriteRoomData extends RoomData {
  favorited_at: string;
}

export interface RoomListParams {
  market?: string;
  ville?: string;
  quartier?: string;
  category?: string;
  prixMin?: number;
  prixMax?: number;
  chambres?: number;
  disponible?: boolean;
  promoGroup?: string;
  q?: string;
  page?: number;
  limit?: number;
}

export interface RoomListPage {
  items: RoomData[];
  total: number;
  page: number;
  limit: number;
}

export const apiRooms = {
  // `fresh: true` contourne le cache mémoire : réservé aux écrans de gestion
  // (back-office) qui doivent refléter l'état exact de la base au montage.
  list: (market?: string, opts?: { fresh?: boolean }) => {
    const path = withLang(market ? `/public/rooms?market=${market}` : '/public/rooms');
    if (opts?.fresh) return request<RoomData[]>(path, { cache: 'no-cache' });
    return cachedGet<RoomData[]>(path);
  },
  /** Catalogue groupé par marché, plafonné à `limit` annonces par marché. */
  byMarket: (limit = 6, category = 'appartement') =>
    cachedGet<MarketRoomGroup[]>(
      withLang(`/public/rooms/by-market?limit=${limit}&category=${encodeURIComponent(category)}`),
    ),
  // Liste filtrée et paginée côté serveur : la page ne télécharge plus
  // tout le catalogue pour filtrer en mémoire.
  listPaged: (params: RoomListParams) => {
    const search = new URLSearchParams();
    if (params.market) search.set('market', params.market);
    if (params.ville) search.set('ville', params.ville);
    if (params.quartier) search.set('quartier', params.quartier);
    if (params.category) search.set('category', params.category);
    if (params.prixMin !== undefined) search.set('prix_min', String(params.prixMin));
    if (params.prixMax !== undefined) search.set('prix_max', String(params.prixMax));
    if (params.chambres !== undefined) search.set('chambres', String(params.chambres));
    if (params.disponible !== undefined) search.set('disponible', String(params.disponible));
    if (params.promoGroup) search.set('promo_group', params.promoGroup);
    if (params.q) search.set('q', params.q);
    if (params.page !== undefined) search.set('page', String(params.page));
    if (params.limit !== undefined) search.set('limit', String(params.limit));
    const lang = i18n.language?.split('-')[0];
    if (lang === 'en' || lang === 'es') search.set('lang', lang);
    const qs = search.toString();
    return cachedGet<RoomListPage>(`/public/rooms${qs ? `?${qs}` : ''}`);
  },
  listMine: () => request<RoomData[]>('/gerant/rooms/mine'),
  getPopular: (market: string) => cachedGet<RoomData[]>(withLang(`/public/rooms/popular?market=${market}`)),
  listAvailable: (market: string, arrivee: string, depart: string, ville?: string) =>
    request<RoomData[]>(
      withLang(
        `/public/rooms/available?market=${market}&arrivee=${arrivee}&depart=${depart}` +
          (ville ? `&ville=${encodeURIComponent(ville)}` : '')
      )
    ),
  get: (id: string) => request<RoomData>(withLang(`/public/rooms/${id}`), { public: true }),
  villes: (market?: string) =>
    request<string[]>(market ? `/public/rooms/villes?market=${market}` : '/public/rooms/villes', { public: true }),
  quartiers: (market?: string) =>
    request<string[]>(market ? `/public/rooms/quartiers?market=${market}` : '/public/rooms/quartiers', { public: true }),
  create: (data: Omit<RoomData, 'id'>) => request<RoomData>('/gerant/rooms', { method: 'POST', body: JSON.stringify(data) }),
  update: (id: string, data: Partial<RoomData>) => request<RoomData>(`/gerant/rooms/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  delete: (id: string) => request<void>(`/gerant/rooms/${id}`, { method: 'DELETE' }),
  toggle: (id: string) => request<RoomData>(`/gerant/rooms/${id}/toggle`, { method: 'PATCH' }),
};

// ── Favoris client ──
// Endpoints authentifiés : le client ajoute/retire une chambre avec le cœur.
// Une réservation n'a aucun effet sur cette liste.
export const apiFavorites = {
  list: () => request<FavoriteRoomData[]>('/client/favorites'),
  add: (roomId: string) =>
    request<{ room_id: string; favorite: boolean; room: FavoriteRoomData }>(
      `/favorites/${encodeURIComponent(roomId)}`,
      { method: 'POST' },
    ),
  remove: (roomId: string) =>
    request<{ room_id: string; favorite: boolean }>(
      `/favorites/${encodeURIComponent(roomId)}`,
      { method: 'DELETE' },
    ),
};

// ── Banners ──
/** Logements suggérés d'après le pays du visiteur (géolocalisation IP). */
export interface LocalRoomsResponse {
  market: MarketCode | null;
  rooms: RoomData[];
}

export interface DetectedMarketResponse {
  market: MarketCode | null;
  countryCode: string | null;
  /** 'review' = IP anonymisée/incohérente : ne pas auto-sélectionner le marché. */
  status?: 'ok' | 'review' | 'unknown';
}

/** Ville la plus fournie en logements, utilisée pour une section dédiée. */
export interface TopCity {
  market: MarketCode;
  ville: string;
  count: number;
}

export interface TopCitiesResponse {
  cities: TopCity[];
}

export interface CityRoomsResponse extends LocalRoomsResponse {
  ville: string;
}

/**
 * Surcharge de marché réservée au développement : une IP locale (127.0.0.1)
 * ne donne aucun pays. Le backend n'honore `market` QUE hors production, donc
 * ce paramètre ne peut pas être utilisé par un visiteur en ligne.
 */
function discoverMarketOverride(): string {
  if (!import.meta.env.DEV || typeof window === 'undefined') return '';
  const value = new URLSearchParams(window.location.search).get('market');
  return value && /^[A-Za-z]{2}$/.test(value)
    ? encodeURIComponent(value.toUpperCase())
    : '';
}

export const apiDiscover = {
  /**
   * Pays du visiteur détecté par le backend, sans dépendre de la présence de
   * logements. `cachedGet` déduplit les appels du header et du footer pendant
   * 60 s ; le service worker n'intercepte pas cette URL (NEVER_INTERCEPT),
   * donc aucune réponse périmée n'est resservie d'une visite à l'autre.
   */
  market: () => {
    const override = discoverMarketOverride();
    const suffix = override ? `?market=${override}` : '';
    return cachedGet<DetectedMarketResponse>(`/public/discover/market${suffix}`);
  },
  localRooms: (limit = 4) => {
    const override = discoverMarketOverride();
    const suffix = override ? `&market=${override}` : '';
    return cachedGet<LocalRoomsResponse>(
      withLang(`/public/discover/local-rooms?limit=${limit}${suffix}`),
    );
  },
  neighborRooms: (limit = 4) =>
    cachedGet<LocalRoomsResponse>(withLang(`/public/discover/neighbor-rooms?limit=${limit}`)),
  weekendRooms: (limit = 4) =>
    cachedGet<LocalRoomsResponse>(withLang(`/public/discover/weekend-rooms?limit=${limit}`)),
  /**
   * Villes avec le plus de logements disponibles, avec celles du marché du
   * visiteur (IP) en premier. Réponse dépendante de l'IP : aucun cache public.
   */
  topCities: (limit = 8) => {
    const override = discoverMarketOverride();
    const suffix = override ? `&market=${override}` : '';
    return request<TopCitiesResponse>(`/public/discover/top-cities?limit=${limit}${suffix}`, {
      public: true,
    });
  },
  /** Logements disponibles d'une ville précise. */
  cityRooms: (market: string, ville: string, limit = 4) =>
    cachedGet<CityRoomsResponse>(
      withLang(
        `/public/discover/city-rooms?market=${encodeURIComponent(market)}&ville=${encodeURIComponent(ville)}&limit=${limit}`,
      ),
    ),
};

export interface BannerData {
  id: string;
  section: string;
  img: string;
  /** Facultatif : le landing retombe sur un libellé par défaut. */
  alt?: string | null;
  /** Facultatif : le visuel s'affiche alors sans lien cliquable. */
  link?: string | null;
  market: MarketCode;
  order: number;
}

export const apiBanners = {
  list: async (market?: string, section?: string) => {
    const params = new URLSearchParams();
    if (market) params.set('market', market);
    if (section) params.set('section', section);
    const query = params.toString();
    const items = await cachedGet<BannerData[]>(withLang(query ? `/public/banners?${query}` : '/public/banners'));
    return (Array.isArray(items) ? items : []).map((b) => ({ ...b, img: resolveMediaUrl(b.img) }));
  },
};

// ── Events ──
// `market` est obligatoire côté API (400 sinon) : sans lui, les villes CI et
// BJ se mélangeraient et le marqueur de la carte serait faux.
export interface EventData {
  id: string;
  market: MarketCode;
  city: string;
  title: string;
  description: string;
  event_date: string;
  img: string | null;
  alt: string | null;
  created_at?: string;
}

export const apiEvents = {
  list: (market: string) => cachedGet<EventData[]>(withLang(`/public/events?market=${market}`)),
};

// ── Tourisme ──
// Une destination = une carte de la section Tourisme. Le serveur répond par
// la partition { big, small } : `big` = les grosses cartes (ville avec un
// événement dans les 30 prochains jours, ou « mettre en avant » coché par un
// admin), `small` = le reste — jamais de carte inventée pour compléter.
export interface DestinationData {
  id: string;
  market: MarketCode;
  city: string;
  title: string;
  description: string;
  img: string;
  alt: string | null;
  featured: boolean;
  created_at?: string;
}

export interface TourismPartition {
  big: DestinationData[];
  small: DestinationData[];
}

export const apiTourism = {
  list: (market: string) => cachedGet<TourismPartition>(withLang(`/public/tourism?market=${market}`)),
};

// ── Escapades ──
// Carte de la section Escapade weekend. `market` obligatoire (400 sinon) :
// sans lui, les cartes CI et BJ se mélangeraient. images[0] = couverture
// de la carte ; le carrousel complet s'affiche dans le panneau de détail.
// alt est dérivé de `lieu` au rendu (pas de champ dédié côté base).
export interface EscapadeData {
  id: string;
  market: MarketCode;
  lieu: string;
  description: string;
  images: string[];
  created_at?: string;
}

export const apiEscapades = {
  list: (market: string) => cachedGet<EscapadeData[]>(withLang(`/public/escapades?market=${market}`)),
};

// ── Reservations ──
/**
 * Vie financière d'une réservation, distincte de la décision du gérant
 * (`statut`). `pending` = checkout ouvert mais pas encore confirmé.
 */
export type ReservationPaymentStatus =
  | 'unpaid'
  | 'pending'
  | 'deposit_paid'
  | 'paid'
  | 'refund_pending'
  | 'partially_refunded'
  | 'refunded'
  | 'failed';

/** Paiement joint à une réservation à la création (aucune clé n'y figure). */
export interface BookingPaymentInfo {
  state: 'checkout' | 'paid';
  reference?: string;
  checkout_url?: string;
  amount?: number;
  currency?: string;
  amount_xof?: number;
  expires_at?: string;
}

export interface ReservationData {
  id: string;
  client_name: string;
  client_email: string;
  client_phone: string;
  room_id: string;
  room_title: string;
  date_debut: string;
  date_fin: string;
  duree_nombre: number | null;
  duree_unite: DureeUnite | null;
  montant: number;
  statut: 'en_attente' | 'confirmee' | 'annulee';
  created_at: string;
  responded_at: string | null;
  gerant_phone?: string | null;
  gerant_nom?: string | null;
  gerant_prenom?: string | null;
  gerant_is_verified?: boolean;
  gerant_is_premium?: boolean;
  /** Clé d'idempotence générée côté client (anti doublon des rejeux). */
  client_key?: string | null;
  payment_status?: ReservationPaymentStatus;
  paid_at?: string | null;
  /** Montant déjà remboursé (0 si aucun remboursement). */
  refunded_amount?: number | null;
  /** Checkout ouvert (ou état payé) au moment de la création. */
  payment?: BookingPaymentInfo | null;
}

export interface ClientReservationData {
  id: string;
  room_title: string;
  date_debut: string;
  date_fin: string;
  duree_nombre: number | null;
  duree_unite: DureeUnite | null;
  statut: 'en_attente' | 'confirmee' | 'annulee';
  created_at: string;
  payment_status?: ReservationPaymentStatus;
  paid_at?: string | null;
  refunded_amount?: number | null;
}

export interface ClientMineReservationData extends ClientReservationData {
  room_id: string | null;
  montant: number | null;
  responded_at: string | null;
  room?: { img: string | null; alt: string | null; description: string | null } | null;
  /** Date limite d'annulation (24 h avant l'arrivée), fournie par l'API. */
  cancellation_deadline?: string | null;
}

export type ReservationCreatePayload = Omit<
  ReservationData,
  | 'id'
  | 'created_at'
  | 'responded_at'
  | 'statut'
  | 'duree_nombre'
  | 'duree_unite'
  | 'payment_status'
  | 'paid_at'
  | 'payment'
> & {
  duree_nombre: number;
  duree_unite: DureeUnite;
};

export type ReservationPaymentStart =
  | {
      state: 'checkout';
      reference: string;
      checkout_url: string;
      redirectUrl?: string;
      checkoutId?: string;
      amount: number;
      currency: string;
      amount_xof: number;
      expires_at: string;
    }
  | { state: 'paid'; reference?: string };

export interface ReservationPaymentConfirmation {
  success: boolean;
  already_paid: boolean;
  payment_status: ReservationPaymentStatus;
  paid_at: string | null;
  reservation: ReservationData | null;
}

/** Résultat d'une demande de remboursement (null : rien à rembourser). */
export interface ReservationRefundOutcome {
  requested: boolean;
  status:
    | 'requested'
    | 'processing'
    | 'succeeded'
    | 'failed'
    | 'manual_required'
    | 'canceled'
    | null;
  refundId?: string | null;
  reason?: string;
  details?: string;
}

export type ReservationCancelResult = ClientMineReservationData & {
  refund?: ReservationRefundOutcome;
};

export const apiReservations = {
  list: () => request<ReservationData[]>('/gerant/reservations'),
  /** Demandes en attente du gérant (endpoint dédié, pas le fil client). */
  gerantPending: () => request<{ count: number }>('/gerant/reservations/pending'),
  listMine: () => request<ClientMineReservationData[]>('/client/reservations'),
  cancelMine: (id: string) =>
    request<ReservationCancelResult>(`/client/reservations/${id}/cancel`, { method: 'POST' }),
  create: (data: ReservationCreatePayload) => request<ReservationData>('/client/reservations', { method: 'POST', body: JSON.stringify(data) }),
  updateStatut: (id: string, statut: string) => request<ReservationData>(`/gerant/reservations/${id}`, { method: 'PATCH', body: JSON.stringify({ statut }) }),
  /** (Ré)ouvre le checkout pawaPay d'une réservation. Aucun montant n'est envoyé. */
  startPayment: (id: string) =>
    request<ReservationPaymentStart>(`/client/reservations/${id}/payment`, { method: 'POST' }),
  /** Confirme le retour de checkout ; le webhook reste le chemin nominal. */
  confirmPayment: (reference: string, token?: string) =>
    request<ReservationPaymentConfirmation>('/client/reservations/payment/confirm', {
      method: 'POST',
      body: JSON.stringify({ reference, confirm_token: token }),
    }),
  checkConflict: (roomId: string, dateDebut: string, dateFin: string, excludeId?: string) =>
    request<{ hasConflict: boolean }>(`/public/reservations/check?room_id=${roomId}&date_debut=${dateDebut}&date_fin=${dateFin}${excludeId ? `&exclude_id=${excludeId}` : ''}`),
};

// ── Newsletter ──
interface NewsletterSubscribeData {
  email: string;
  market?: MarketCode;
}

export const apiNewsletter = {
  subscribe: (data: NewsletterSubscribeData) =>
    request<{ id?: string; email?: string; message?: string }>('/public/newsletter', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
};

export interface TranslationReportData {
  entityType: string;
  entityId: string;
  locale: string;
  field: string;
  value: string;
}

export const apiTranslations = {
  report: (data: TranslationReportData) =>
    request<void>('/public/translations/report', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
};

// ── Contact (formulaire « Contactez-nous ») ──
export interface ContactPayload {
  nom: string;
  prenom?: string;
  email: string;
  telephone?: string;
  pays: string;
  sujet: 'reservation' | 'compte-gerant' | 'partenariat' | 'presse' | 'autre';
  message: string;
  market?: MarketCode;
  /** Pot de miel : doit rester vide (vide côté client, rempli par les robots). */
  website?: string;
}

export const apiContact = {
  send: (data: ContactPayload) =>
    request<{ message: string; id?: string }>('/public/contact', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
};

// ── Notifications ──
export const apiNotifications = {
  listAdmin: () => request<any[]>('/gerant/notifications'),
  listClient: () => request<any[]>('/client/notifications'),
  markRead: (id: string) => request<void>(`/gerant/notifications/${id}/read`, { method: 'PATCH' }),
  markReadClient: (id: string) => request<void>(`/client/notifications/${id}/read`, { method: 'PATCH' }),
  createClient: (data: any) => request<any>('/gerant/notifications/client', { method: 'POST', body: JSON.stringify(data) }),
};

// ── Upload ──
export const apiUpload = {
  upload: async (file: File, bucket?: string): Promise<{ url: string; path: string }> => {
    const headers: Record<string, string> = {};
    if (authTokenGetter) {
      const token = await authTokenGetter();
      if (token) headers['Authorization'] = `Bearer ${token}`;
    }
    const formData = new FormData();
    formData.append('file', file);
    if (bucket) formData.append('bucket', bucket);
    const res = await fetch(`${API_BASE}/upload`, { method: 'POST', headers, body: formData });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || 'Upload failed');
    }
    const data = await parseJsonBody<{ url: string; path: string }>(res);
    if (!data?.url) throw new Error('Upload failed: réponse vide');
    return { ...data, url: resolveMediaUrl(data.url) };
  },
};

// ── Gerants ──
export interface GerantData {
  id: string;
  clerk_user_id: string;
  email: string;
  nom: string;
  prenom: string;
  phone: string | null;
  /** Adresse de domicile saisie à l'étape 1 de la vérification. */
  address?: string | null;
  date_of_birth?: string | null;
  nationality?: string | null;
  market: MarketCode;
  /** Gérant principal : peut publier pour des partenaires sur tous les marchés. */
  is_principal?: boolean;
  principal_scope?: 'none' | 'market' | 'global';
  is_verified: boolean;
  verified_at: string | null;
  verification_requested_at: string | null;
  verification_status: 'none' | 'pending' | 'under_review' | 'approved' | 'rejected';
  verification_rejection_reason: string | null;
  verification_submitted_at: string | null;
  verification_reviewed_at: string | null;
  property_maps_url: string | null;
  property_lat: number | null;
  property_lng: number | null;
  is_premium: boolean;
  premium_expires_at: string | null;
  created_at: string;
}

export type VerificationDocType = 'national_id' | 'proof_of_address' | 'selfie';

export interface VerificationDocument {
  id: string;
  gerant_id: string;
  document_type: VerificationDocType;
  file_url: string | null;
  file_path: string;
  original_filename: string | null;
  mime_type: string | null;
  file_size: number | null;
  status: 'pending' | 'approved' | 'rejected';
  rejection_reason: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
}

interface PropertyAddress {
  property_maps_url: string | null;
  property_lat: number | null;
  property_lng: number | null;
}

export interface VerificationStatusResponse extends PropertyAddress {
  verification_status: string;
  verification_rejection_reason: string | null;
  verification_submitted_at: string | null;
  verification_reviewed_at: string | null;
  documents: VerificationDocument[];
}

export const apiGerants = {
  getMe: () => {
    return request<GerantData>('/gerant/profile');
  },
  updateMe: (data: {
    nom?: string;
    prenom?: string;
    phone?: string;
    address?: string;
    date_of_birth?: string;
    nationality?: string;
  }) => request<GerantData>('/gerant/profile', { method: 'PATCH', body: JSON.stringify(data) }),
  deleteDocument: (_id: string, docId: string) =>
    request<void>(`/gerant/profile/documents/${docId}`, { method: 'DELETE' }),
  getDocuments: (_id: string) =>
    request<VerificationDocument[]>('/gerant/profile/documents'),
  addDocument: (
    _id: string,
    data: {
      document_type: VerificationDocType;
      file_path: string;
      original_filename?: string;
      mime_type?: string;
      file_size?: number;
      replace?: boolean;
    },
  ) =>
    request<VerificationDocument>('/gerant/profile/documents', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  submitVerification: (_id: string) =>
    request<{ success: boolean; gerant: GerantData }>('/gerant/profile/submit-verification', { method: 'POST' }),
  setPropertyAddress: (_id: string, mapsUrl: string, lat?: number, lng?: number) =>
    request<PropertyAddress & { verification_status: string }>('/gerant/profile/property-address', {
      method: 'PATCH',
      body: JSON.stringify(lat !== undefined && lng !== undefined ? { maps_url: mapsUrl, lat, lng } : { maps_url: mapsUrl }),
    }),
  getVerificationStatus: (_id: string) =>
    request<VerificationStatusResponse>('/gerant/profile/verification-status'),
};

// ── Contacts partenaires (gérant principal uniquement) ──
/**
 * Un partenaire n'est pas un compte utilisateur : c'est un simple contact
 * enregistré par le gérant principal lors de la publication d'un logement.
 * `phone` est une donnée privée : ne jamais l'afficher hors de l'espace gérant.
 */
export interface Partner {
  id: string;
  manager_id: string;
  nom: string;
  prenom: string | null;
  phone: string;
  email: string | null;
  created_at: string;
  updated_at?: string;
}

export const apiPartners = {
  list: () => request<Partner[]>('/gerant/partners'),
  create: (data: { nom: string; prenom?: string; phone: string; email?: string }) =>
    request<Partner>('/gerant/partners', { method: 'POST', body: JSON.stringify(data) }),
  get: (id: string) => request<Partner>(`/gerant/partners/${id}`),
  update: (id: string, data: Partial<Pick<Partner, 'nom' | 'prenom' | 'phone' | 'email'>>) =>
    request<Partner>(`/gerant/partners/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  delete: (id: string) => request<void>(`/gerant/partners/${id}`, { method: 'DELETE' }),
};

// ── Reversements (phase 4) ──
/** Moyen de reversement déclaré par le gérant. */
export type PayoutMethod = 'mobile_money' | 'bank_transfer';

/** Statut interne d'un reversement — jamais un statut prestataire brut. */
export type PayoutStatus = 'scheduled' | 'processing' | 'paid' | 'failed' | 'canceled';

/** Nature du mouvement : versement d'un séjour ou retrait demandé. */
export type PayoutKind = 'reservation' | 'withdrawal';

export interface PayoutSettingsData {
  method: PayoutMethod | null;
  phone: string | null;
  provider: string | null;
  bank_code: string | null;
  bank_name: string | null;
  account_number: string | null;
  holder_name: string | null;
  /** Coordonnées complètes ET validées par un administrateur. */
  verified: boolean;
  verified_at: string | null;
  /** Champs encore manquants (`method`, `phone`, `provider`…). */
  missing_fields: string[];
  /** Opérateurs pawaPay autorisés sur le marché du gérant. */
  providers: string[];
}

export interface PayoutSettingsInput {
  method: PayoutMethod;
  phone?: string | null;
  provider?: string | null;
  bank_code?: string | null;
  bank_name?: string | null;
  account_number?: string | null;
  holder_name: string;
}

export interface PayoutData {
  id: string;
  reference: string;
  reservation_id: string | null;
  kind: PayoutKind;
  gross_amount: number;
  commission_amount: number;
  refunded_amount: number;
  net_amount: number;
  currency: string;
  status: PayoutStatus;
  scheduled_for: string;
  paid_at: string | null;
  failure_code: string | null;
  /** Date de la demande pour un retrait explicite. */
  requested_at: string | null;
  created_at: string;
}

/** Portefeuille du gérant : séjours terminés, retraits en cours, déjà versé. */
export interface PayoutBalanceData {
  currency: string;
  /** Net cumulé des séjours terminés, payés et non annulés. */
  earned: number;
  /** Montant retirable maintenant. */
  available: number;
  /** Retraits en cours de traitement. */
  pending: number;
  /** Déjà versé sur le compte du gérant. */
  paid: number;
  last_payout_at: string | null;
  /** Commission prélevée sur les séjours, selon le statut du gérant. */
  commission_percent: number;
  /** Case de la grille : premium_verified | verified | premium | none. */
  commission_tier: string;
}

export interface PayoutWithdrawalData {
  payout: PayoutData;
  balance: PayoutBalanceData;
}

export const apiPayouts = {
  getSettings: () => request<PayoutSettingsData>('/gerant/payouts/settings'),
  saveSettings: (data: PayoutSettingsInput) =>
    request<PayoutSettingsData>('/gerant/payouts/settings', {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  listMine: () => request<PayoutData[]>('/gerant/payouts/mine'),
  getBalance: () => request<PayoutBalanceData>('/gerant/payouts/balance'),
  /** Sans montant : demande tout le solde disponible. */
  requestWithdrawal: (amount?: number) =>
    request<PayoutWithdrawalData>('/gerant/payouts/withdrawals', {
      method: 'POST',
      body: JSON.stringify(amount === undefined ? {} : { amount }),
    }),
};

// ── Premium ──
/**
 * Réponse d'initiation pawaPay : `reference` + `checkout_url` (le reste est
 * informatif).
 */
interface PremiumInitiateResponse {
  reference: string;
  checkout_url: string;
  redirect_url?: string;
  amount?: number;
  currency?: string;
  amount_xof?: number;
  expires_at?: string;
}

interface PremiumConfirmResponse {
  success: boolean;
  already_active: boolean;
  premium_expires_at: string | null;
  gerant: GerantData;
}

/** Formules premium proposées par la page gérant. */
export type PremiumPlanId = 'monthly' | 'quarterly' | 'yearly';

export const apiPremium = {
  /**
   * Ouvre un checkout pour la formule choisie. Le montant n'est jamais envoyé :
   * le serveur résout prix et durée à partir de `plan`.
   */
  initiate: (market: string, plan?: PremiumPlanId) =>
    request<PremiumInitiateResponse>('/gerant/premium/initiate', {
      method: 'POST',
      body: JSON.stringify(plan ? { market, plan } : { market }),
    }),
  confirm: (reference: string) =>
    request<PremiumConfirmResponse>('/gerant/premium/confirm', {
      method: 'POST',
      body: JSON.stringify({ reference }),
    }),
};

// ── Auth (rôles) ──
export type AuthRole = 'client' | 'gerant';

export interface AuthBootstrapResponse {
  role: AuthRole | null;
  profile_role: AuthRole | null;
  clerk_role: AuthRole | null;
  /** Marché du compte ; présent sur un 409 quand l'URL vise un autre marché. */
  market?: string;
}

export const apiAuth = {
  me: () => request<AuthBootstrapResponse>('/auth/me'),
  bootstrap: (data: { role: AuthRole; market?: MarketCode; timezone?: string; languages?: string }) =>
    request<AuthBootstrapResponse>('/auth/bootstrap', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
};

// ── Clients ──
export interface ClientProfileData {
  id: string;
  clerk_user_id: string;
  email: string;
  nom: string | null;
  prenom: string | null;
  telephone: string | null;
  market: MarketCode;
  created_at: string;
}

export const apiClients = {
  getMe: () => request<ClientProfileData>('/client/profile'),
  create: (data: {
    clerk_user_id: string;
    email: string;
    nom?: string;
    prenom?: string;
    telephone?: string;
    market: MarketCode;
  }) => request<ClientProfileData>('/client/register', { method: 'POST', body: JSON.stringify(data) }),
  updateMe: (data: { nom?: string; prenom?: string; telephone?: string }) =>
    request<ClientProfileData>('/client/profile', { method: 'PATCH', body: JSON.stringify(data) }),
};

// ── Reviews ──
export interface ReviewScores {
  note_proprete: number | null;
  note_exactitude: number | null;
  note_arrivee: number | null;
  note_communication: number | null;
  note_emplacement: number | null;
  note_rapport_qualite_prix: number | null;
}

export interface ReviewData {
  id: string;
  room_id: string | null;
  gerant_id: string | null;
  client_name: string;
  reservation_id?: string;
  note_appartement: number;
  note_gerant: number;
  commentaire: string | null;
  created_at: string;
  /** Notes par critère (absentes sur les avis historiques). */
  note_proprete?: number | null;
  note_exactitude?: number | null;
  note_arrivee?: number | null;
  note_communication?: number | null;
  note_emplacement?: number | null;
  note_rapport_qualite_prix?: number | null;
}

export interface RoomReviewDistributionItem {
  /** Note (1 à 5 étoiles). */
  note: number;
  /** Nombre d'avis ayant cette note. */
  count: number;
  /** Pourcentage du total d'avis (arrondi à 0,1). */
  percent: number;
}

export interface RoomReviewsResponse {
  reviews: ReviewData[];
  room_avg: number | null;
  room_count: number;
  /** Répartition des notes par étoile, calculée côté backend. */
  room_distribution: RoomReviewDistributionItem[];
  gerant_avg: number | null;
  gerant_count: number;
  /** Moyennes par critère, calculées côté backend. */
  scores?: ReviewScores | null;
}

export interface FeaturedReviewData {
  id: string;
  client_name: string;
  note_appartement: number;
  commentaire: string;
  created_at: string;
  room: { title: string | null; ville: string | null; market: string | null } | null;
  /** Moyenne de tous les avis de la chambre (null si aucun avis). */
  room_avg: number | null;
}

export const apiReviews = {
  listByRoom: (roomId: string) =>
    request<RoomReviewsResponse>(
      withLang(`/public/reviews?room_id=${encodeURIComponent(roomId)}`),
      { public: true },
    ),
  listMine: () => request<ReviewData[]>('/client/reviews/mine'),
  featured: () => cachedGet<FeaturedReviewData[]>(withLang('/public/reviews/featured')),
  create: (data: {
    reservation_id: string;
    note_appartement: number;
    note_gerant: number;
    commentaire?: string;
  } & Partial<ReviewScores>) =>
    request<ReviewData>('/client/reviews', { method: 'POST', body: JSON.stringify(data) }),
};

// ── Messagerie client ↔ gérant (par chambre) ──
export interface MessageRoomRef {
  id: string;
  title: string | null;
  img: string | null;
  market: string | null;
}

export interface Message {
  id: string;
  conversation_id: string;
  sender_role: 'client' | 'gerant';
  body: string;
  read_at: string | null;
  created_at: string;
}

export interface Conversation {
  id: string;
  room_id: string;
  client_id: string;
  gerant_id: string;
  client_name: string;
  client_email: string;
  last_message_at: string | null;
  created_at: string;
  /** Présent sur GET conversation et sur les boîtes de réception. */
  room?: MessageRoomRef | null;
  /** Dernier message — boîte de réception uniquement (RPC). */
  last_message?: Message | null;
  /** Messages non lus reçus — boîte de réception uniquement (RPC). */
  unread_count?: number;
}

export interface InboxPage {
  items: Conversation[];
  total: number;
  page: number;
  limit: number;
}

export const apiMessages = {
  inbox: (page = 1) =>
    request<InboxPage>(`/client/messages/conversations?page=${page}`),
  gerantInbox: (page = 1) =>
    request<InboxPage>(`/gerant/messages/conversations?page=${page}`),
  getOrCreateConversation: (roomId: string) =>
    request<Conversation>('/client/messages/conversations', {
      method: 'POST',
      body: JSON.stringify({ room_id: roomId }),
    }),
  getConversation: (id: string) =>
    request<Conversation>(`/client/messages/conversations/${encodeURIComponent(id)}`),
  listMessages: (id: string, page = 1) =>
    request<Message[]>(
      `/client/messages/conversations/${encodeURIComponent(id)}/messages?page=${page}`,
    ),
  sendMessage: (id: string, body: string) =>
    request<Message>(
      `/client/messages/conversations/${encodeURIComponent(id)}/messages`,
      { method: 'POST', body: JSON.stringify({ body }) },
    ),
  markRead: (id: string) =>
    request<{ updated: number }>(
      `/client/messages/conversations/${encodeURIComponent(id)}/read`,
      { method: 'POST' },
    ),
  /** Compteur non lus du client connecté (badge d'en-tête). */
  unread: () => request<{ count: number }>('/client/messages/unread'),
  /** Compteur non lus du gérant connecté (badge de la barre latérale). */
  gerantUnread: () => request<{ count: number }>('/gerant/messages/unread'),
};
