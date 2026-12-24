import type { MarketCode } from '../config/markets';

import { API_BASE, REQUEST_TIMEOUT_MS, parseJsonBody, clearApiCache, resolveMediaUrl } from './api';
import type { VerificationDocument } from './api';

// F4 : le jeton admin vit dans un cookie HttpOnly posé par le serveur ; il
// n'est jamais accessible au JavaScript (aucun localStorage/sessionStorage de
// secret). On ne garde côté navigateur qu'un *indice* non sensible pour éviter
// un appel réseau inutile quand l'utilisateur n'a manifestement pas de session.
const SESSION_HINT_KEY = 'admin_session';
const LEGACY_TOKEN_KEY = 'admin_token';

function readSessionHint(): string | null {
  try {
    if (sessionStorage.getItem(SESSION_HINT_KEY)) return '1';
    // Migration : un ancien jeton persisté n'est plus utilisable (plus envoyé
    // en Bearer) mais signale une session probable → on tente /me.
    if (localStorage.getItem(LEGACY_TOKEN_KEY)) return '1';
    return null;
  } catch {
    return null;
  }
}

let adminSessionHint: string | null = readSessionHint();

/** A%mis (window) quand le serveur rAcpond 401 : token expirAc ou rAcvoquAc. */
export const ADMIN_UNAUTHORIZED_EVENT = 'admin:unauthorized';

/** Erreur levée quand l'API admin répond 401 (session absente/expirée). */
export class AdminUnauthorizedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AdminUnauthorizedError';
  }
}

export function setAdminToken(active: string | null) {
  adminSessionHint = active ? '1' : null;
  try {
    localStorage.removeItem(LEGACY_TOKEN_KEY);
    if (active) {
      sessionStorage.setItem(SESSION_HINT_KEY, '1');
    } else {
      sessionStorage.removeItem(SESSION_HINT_KEY);
    }
  } catch {
    // Stockage indisponible (navigation privée stricte) : l'indice vit en
    // mémoire pour la durée de l'onglet.
  }
}

export function getAdminToken(): string | null {
  return adminSessionHint;
}

function notifyUnauthorized() {
  // Purge immédiate + signal global : le guard et le layout réagissent sans
  // attendre un refresh manuel (sinon le back-office reste « mort » en silence
  // jusqu'à F5, token 24 h déjà expiré).
  setAdminToken(null);
  window.dispatchEvent(new Event(ADMIN_UNAUTHORIZED_EVENT));
}

async function adminRequest<T>(path: string, options?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options?.headers as Record<string, string>),
  };

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
    // F4 : le cookie HttpOnly admin est envoyé avec chaque appel.
    credentials: 'include',
    signal: options?.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  }).catch((e: unknown) => {
    if (e instanceof Error && e.name === 'TimeoutError') {
      throw new Error('Délai dépassé. Vérifiez votre connexion puis réessayez.');
    }
    throw e;
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) {
      notifyUnauthorized();
      throw new AdminUnauthorizedError(body.error || 'Session expirée');
    }
    throw new Error(body.error || `API error ${res.status}`);
  }
  // Une mutation admin (bannières, événements, promos…) invalide le cache
  // public de la home pour que les changements apparaissent immédiatement.
  if ((options?.method ?? 'GET').toUpperCase() !== 'GET') clearApiCache();
  return parseJsonBody<T>(res);
}

export type AdminPermissionKey =
  | 'gerants'
  | 'drivers'
  | 'reservations'
  | 'bannieres'
  | 'evenements'
  | 'destinations'
  | 'escapades'
  | 'promotions'
  | 'stats';

export interface AdminData {
  id: string;
  email: string;
  nom: string;
  prenom: string;
  /** Présents depuis /admin/me (absents de la réponse de login). */
  is_superadmin?: boolean;
  permissions?: AdminPermissionKey[];
}

export interface AdminPermissionDef {
  key: AdminPermissionKey;
  label: string;
  description: string;
}

export interface AdminTeamMember {
  id: string;
  email: string;
  nom: string;
  prenom: string;
  is_superadmin: boolean;
  permissions: AdminPermissionKey[];
  created_at: string;
  updated_at: string;
}

export interface AdminTeamCreatePayload {
  email: string;
  password: string;
  nom: string;
  prenom: string;
  permissions: AdminPermissionKey[];
}

export interface AdminTeamUpdatePayload {
  email?: string;
  password?: string;
  nom?: string;
  prenom?: string;
  permissions?: AdminPermissionKey[];
  is_superadmin?: boolean;
}

export interface AdminStats {
  gerants: {
    total: number;
    verified: number;
    pendingVerifications: number;
    premium: number;
    byMarket: Partial<Record<MarketCode, number>>;
    newThisMonth: number;
  };
  rooms: {
    total: number;
    available: number;
    unavailable: number;
    /** Répartition par marché. Absent tant que la migration 0037 n'est pas appliquée. */
    byMarket?: Partial<Record<MarketCode, {
      total: number;
      available: number;
      unavailable: number;
    }>>;
  };
  reservations: {
    total: number;
    pending: number;
    confirmed: number;
    cancelled: number;
    totalRevenue: number;
  };
}

export interface TranslationReviewItem {
  entity_type: string;
  entity_id: string;
  locale: 'en' | 'es';
  field: string;
  value: string;
  status: string;
  source_hash: string;
  updated_at: string;
}

export interface TranslationCorrection {
  entityType: string;
  entityId: string;
  locale: 'en' | 'es';
  field: string;
  value: string;
}

// ── Chauffeurs : file de vérification admin (module taxi) ──

/** Cycle de vie d'un compte chauffeur tel que stocké par le backend. */
export type AdminDriverStatus =
  | 'pending_verification'
  | 'verified'
  | 'suspended'
  | 'active';

/** Types de documents exigés pour la vérification chauffeur. */
export type AdminDriverDocType = 'face_photo' | 'driver_license' | 'carte_grise';

/** Motif de suspension : rejet documentaire ou décision manuelle admin. */
export type AdminDriverSuspensionSource = 'document_rejection' | 'admin' | null;

export interface AdminDriver {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  phone_number: string;
  address: string;
  status: AdminDriverStatus;
  suspension_source?: AdminDriverSuspensionSource;
  current_step: string;
  balance?: number;
  is_available: boolean;
  is_online: boolean;
  last_location: string | null;
  created_at: string;
  updated_at: string;
  /** Compteurs de documents de vérification (LEFT JOIN : 0 si aucun). */
  total_documents: number;
  approved_documents: number | null;
  rejected_documents: number | null;
}

export interface AdminDriverDocument {
  id: string;
  driver_id: string;
  type: AdminDriverDocType;
  file_path: string;
  status: 'pending' | 'approved' | 'rejected';
  rejection_reason: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  /** URL signée générée par le backend (GET /api/admin/drivers/:id/documents). */
  signedUrl: string | null;
  /** Statut chauffeur après arbitrage (si modifié par la revue). */
  driverStatus?: AdminDriverStatus;
}

/** Document en attente dans la file globale admin (tous chauffeurs confondus). */
export interface AdminPendingDriverDocument extends AdminDriverDocument {
  driver_first_name: string;
  driver_last_name: string;
  driver_email: string;
  driver_phone_number?: string | null;
  driver_status: AdminDriverStatus;
  driver_suspension_source?: AdminDriverSuspensionSource;
}

export interface AdminDriverDocumentsResponse {
  driver: AdminDriver;
  documents: AdminDriverDocument[];
}

export interface AdminDriverActionResponse {
  message: string;
  driver: AdminDriver;
}

export interface AdminGerant {
  id: string;
  email: string;
  nom: string;
  prenom: string;
  phone: string | null;
  address: string | null;
  date_of_birth: string | null;
  nationality: string | null;
  market: MarketCode;
  /** Gérant principal : publie pour des partenaires sur tous les marchés. */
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
  /** Indice géographique (IP d'inscription), non bloquant. */
  signup_ip?: string | null;
  signup_country?: string | null;
  signup_country_name?: string | null;
  ip_market_mismatch?: boolean;
  /** Vérification multi-signaux du pays déclaré à l'inscription. */
  geo_status?: 'ok' | 'review' | 'blocked';
  geo_confidence?: 'high' | 'medium' | 'low';
  geo_reasons?: string[];
  is_premium: boolean;
  premium_expires_at: string | null;
  /** Coordonnées de reversement déclarées par le gérant (phase 4). */
  payout_method?: 'mobile_money' | 'bank_transfer' | null;
  payout_phone?: string | null;
  payout_provider?: string | null;
  payout_bank_code?: string | null;
  payout_bank_name?: string | null;
  payout_account_number?: string | null;
  payout_holder_name?: string | null;
  payout_verified_at?: string | null;
  created_at: string;
}

export interface AdminBanner {
  id: string;
  section: 'popular' | 'promos' | 'categories' | 'events' | 'hero';
  img: string;
  /** Facultatif : une bannière peut être purement visuelle. */
  alt?: string | null;
  /** Facultatif : pas de lien cliquable si vide. */
  link?: string | null;
  market: MarketCode;
  order: number;
  created_at?: string;
}

export interface AdminEvent {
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

export interface AdminDestination {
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

// Réponse de GET /tourism : le serveur a déjà tranché quelles destinations
// sont grosses cartes. Le back-office concatène `big` puis `small` pour
// obtenir la liste complète dans l'ordre serveur, avec l'effet réel de la
// règle (et du checkbox « mettre en avant »).
export interface AdminTourismPartition {
  big: AdminDestination[];
  small: AdminDestination[];
}

// Carte de la section Escapade weekend : même table que côté public.
// images[0] = couverture ; alt est dérivé de `lieu` au rendu (pas de champ dédié).
export interface AdminEscapade {
  id: string;
  market: MarketCode;
  lieu: string;
  description: string;
  images: string[];
  created_at?: string;
}

export interface AdminReservation {
  id: string;
  client_name: string;
  client_email: string;
  client_phone: string | null;
  room_id: string;
  room_title: string;
  date_debut: string;
  date_fin: string;
  montant: number;
  statut: 'en_attente' | 'confirmee' | 'annulee';
  created_at: string;
  responded_at: string | null;
  gerant_id: string | null;
}

/**
 * Compteurs des cartes du tableau de bord : calculés en SQL sur TOUTES les
 * réservations des gérants non qualifiés (indépendants du filtre statut et
 * de la recherche), comme l'ancien calcul JS sur la liste complète.
 */
export interface AdminReservationCounts {
  total: number;
  pending: number;
  confirmed: number;
  cancelled: number;
}

/** Réponse paginée de GET /api/admin/reservations (filtres en SQL). */
export interface AdminReservationsResponse {
  items: AdminReservation[];
  total: number;
  page: number;
  limit: number;
  counts: AdminReservationCounts;
}

export type AdminPayoutStatus =
  | 'scheduled'
  | 'processing'
  | 'paid'
  | 'failed'
  | 'canceled';

export type AdminPayoutScope =
  | 'all'
  | 'attention'
  | 'failed'
  | 'scheduled'
  | 'processing'
  | 'paid';

/** Ligne du panneau « Reversements aux gérants » (GET /api/admin/payouts). */
export interface AdminPayout {
  id: string;
  reference: string;
  reservation_id: string | null;
  /** 'reservation' (fin de séjour) ou 'withdrawal' (demande du gérant). */
  kind: string;
  gerant_clerk_user_id: string;
  gerant_email: string | null;
  gerant_name: string | null;
  market: string;
  gross_amount: number;
  commission_amount: number;
  refunded_amount: number;
  net_amount: number;
  currency: string;
  destination_type: string;
  destination_phone: string | null;
  destination_provider: string | null;
  destination_holder_name: string | null;
  status: AdminPayoutStatus;
  scheduled_for: string;
  paid_at: string | null;
  failure_code: string | null;
  failure_message: string | null;
  requested_at: string | null;
  created_at: string;
}

export interface AdminPayoutCounts {
  total: number;
  failed: number;
  scheduled: number;
  processing: number;
  paid: number;
}

export interface AdminPayoutsResponse {
  items: AdminPayout[];
  counts: AdminPayoutCounts;
}

export type AdminRefundStatus =
  | 'requested'
  | 'processing'
  | 'succeeded'
  | 'failed'
  | 'manual_required'
  | 'canceled';

export interface AdminRefundReservation {
  clientName: string | null;
  clientEmail: string | null;
  roomTitle: string | null;
  dateDebut: string | null;
  dateFin: string | null;
  statut: string | null;
  paymentStatus: string | null;
}

/** Ligne du panneau « Remboursements à traiter » (GET /api/admin/refunds). */
export interface AdminRefund {
  id: string;
  paymentId: string;
  reservationId: string | null;
  status: AdminRefundStatus;
  amount: number;
  currency: string;
  reason: string;
  reasonDetails: string | null;
  providerStatus: string | null;
  /** Un identifiant provider existe : la relance peut aboutir. */
  hasProviderRefund: boolean;
  /** Le paiement source a un identifiant provider : pawaPay peut rembourser. */
  hasProviderPayment: boolean;
  requestedAt: string;
  updatedAt: string;
  reservation: AdminRefundReservation | null;
}

export interface AdminRefundCounts {
  failed: number;
  manual_required: number;
  processing: number;
  total: number;
}

export interface AdminRefundsResponse {
  items: AdminRefund[];
  total: number;
  counts: AdminRefundCounts;
}

export interface AdminRefundOutcome {
  requested: boolean;
  status: AdminRefundStatus | null;
  refundId: string | null;
  reason?: string;
  details?: string;
}

export interface AdminRefundSyncResult {
  status: AdminRefundStatus;
  synced: boolean;
  reason?: string;
}

export interface AdminNotification {
  id: string;
  type: string;
  room_title: string;
  room_id: string;
  client_name: string | null;
  client_email: string | null;
  client_phone: string | null;
  message: string | null;
  reservation_id: string | null;
  read: boolean;
  date: string;
}

interface AdminNotificationsResponse {
  notifications: AdminNotification[];
  unread_count: number;
}

export const apiAdmin = {
  login: (email: string, password: string) =>
    adminRequest<{ admin: AdminData }>('/admin/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  logout: () =>
    adminRequest<{ ok: boolean }>('/admin/logout', { method: 'POST' }),

  getMe: () => adminRequest<AdminData>('/admin/me'),

  // ── Équipe (gestion des comptes admins, superadmin uniquement) ──

  listTeam: () => adminRequest<AdminTeamMember[]>('/admin/admins'),

  getPermissionCatalog: () => adminRequest<AdminPermissionDef[]>('/admin/admins/permissions'),

  createTeamMember: (payload: AdminTeamCreatePayload) =>
    adminRequest<AdminTeamMember>('/admin/admins', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateTeamMember: (id: string, payload: AdminTeamUpdatePayload) =>
    adminRequest<AdminTeamMember>(`/admin/admins/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteTeamMember: (id: string) =>
    adminRequest<void>(`/admin/admins/${id}`, { method: 'DELETE' }),

  getStats: (period: 'all' | 'month' | 'quarter' | 'year' = 'all') =>
    adminRequest<AdminStats>(`/admin/stats?period=${period}`),

  listTranslationReview: (locale: 'en' | 'es') =>
    adminRequest<TranslationReviewItem[]>(`/admin/translations/review?locale=${locale}`),

  correctTranslation: (payload: TranslationCorrection) =>
    adminRequest<void>('/admin/translations', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  listGlossary: (locale: 'en' | 'es') =>
    adminRequest<Array<{ source_term: string; target_term: string }>>(
      `/admin/translations/glossary?locale=${locale}`,
    ),

  saveGlossaryTerm: (payload: {
    sourceTerm: string;
    locale: 'en' | 'es';
    targetTerm: string;
  }) =>
    adminRequest<void>('/admin/translations/glossary', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  changePassword: (currentPassword: string, newPassword: string) =>
    adminRequest<{ message: string }>('/admin/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),

  // ── Chauffeurs : vérification admin (module taxi) ──

  /** File d'attente des chauffeurs dont la vérification est en attente. */
  getPendingDrivers: () =>
    adminRequest<AdminDriver[]>('/admin/drivers/pending'),

  /** File globale des documents en attente (y compris chauffeurs actifs). */
  getPendingDriverDocuments: () =>
    adminRequest<{ documents: AdminPendingDriverDocument[] }>('/admin/drivers/documents/pending'),

  /** Compteur de documents en attente pour le badge de navigation. */
  getPendingDriverDocumentsCount: () =>
    adminRequest<{ count: number }>('/admin/drivers/documents/pending/count'),

  /** Documents de vérification d'un chauffeur (URLs signées incluses). */
  getDriverDocuments: (driverId: string) =>
    adminRequest<AdminDriverDocumentsResponse>(`/admin/drivers/${driverId}/documents`),

  /** Arbitrage individuel d'un document chauffeur (face_photo / driver_license / carte_grise). */
  reviewDriverDocument: (
    driverId: string,
    docId: string,
    status: 'approved' | 'rejected',
    rejectionReason?: string,
  ) =>
    adminRequest<AdminDriverDocument>(`/admin/drivers/${driverId}/documents/${docId}/review`, {
      method: 'PATCH',
      body: JSON.stringify({ status, rejection_reason: rejectionReason }),
    }),

  /** Valide le chauffeur (Tous les documents doivent être approuvés). */
  approveDriver: (driverId: string) =>
    adminRequest<AdminDriverActionResponse>(`/admin/drivers/${driverId}/approve`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'approved' }),
    }),

  /** Rejette la vérification du chauffeur (motif obligatoire). */
  rejectDriver: (driverId: string, rejectionReason: string) =>
    adminRequest<AdminDriverActionResponse>(`/admin/drivers/${driverId}/reject`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'rejected', rejectionReason }),
    }),

  /** Suspend un chauffeur vérifié (temporairement indisponible). */
  suspendDriver: (driverId: string) =>
    adminRequest<AdminDriverActionResponse>(`/admin/drivers/${driverId}/suspend`, {
      method: 'PATCH',
      body: JSON.stringify({}),
    }),

  /** Réactive un chauffeur suspendu. */
  reactivateDriver: (driverId: string) =>
    adminRequest<AdminDriverActionResponse>(`/admin/drivers/${driverId}/reactivate`, {
      method: 'PATCH',
      body: JSON.stringify({}),
    }),

  getGerants: (params?: { market?: string; verification_status?: string }) => {
    const searchParams = new URLSearchParams();
    if (params?.market) searchParams.set('market', params.market);
    if (params?.verification_status) searchParams.set('verification_status', params.verification_status);
    const qs = searchParams.toString();
    return adminRequest<AdminGerant[]>(`/admin/gerants${qs ? `?${qs}` : ''}`);
  },

  revokeGerantVerification: (id: string) =>
    adminRequest<AdminGerant>(`/admin/gerants/${id}/revoke-verification`, { method: 'PATCH' }),

  /** Désigne (ou retire) le gérant principal. */
    /** Désigne le rôle principal du gérant (global / marché / aucun). */
  setGerantPrincipal: (id: string, principal_scope: 'none' | 'market' | 'global') =>
    adminRequest<AdminGerant>(`/admin/gerants/${id}/principal`, {
      method: 'PATCH',
      body: JSON.stringify({ principal_scope }),
    }),

  /** Valide (ou révoque) les coordonnées de reversement d'un gérant. */
  setPayoutVerification: (id: string, verified: boolean) =>
    adminRequest<{ verified: boolean; verified_at: string | null }>(
      `/admin/gerants/${id}/payout-verification`,
      { method: 'PATCH', body: JSON.stringify({ verified }) },
    ),

  getVerificationDocuments: (gerantId: string) =>
    adminRequest<VerificationDocument[]>(`/admin/gerants/${gerantId}/documents`),

  reviewDocument: (docId: string, status: 'approved' | 'rejected', rejectionReason?: string) =>
    adminRequest<VerificationDocument>(`/admin/documents/${docId}/review`, {
      method: 'PATCH',
      body: JSON.stringify({ status, rejection_reason: rejectionReason }),
    }),

  startGerantReview: (gerantId: string) =>
    adminRequest<AdminGerant>(`/admin/gerants/${gerantId}/start-review`, { method: 'PATCH' }),

  approveGerantVerification: (gerantId: string) =>
    adminRequest<AdminGerant>(`/admin/gerants/${gerantId}/approve-verification`, { method: 'PATCH' }),

  rejectGerantVerification: (gerantId: string, rejectionReason: string) =>
    adminRequest<AdminGerant>(`/admin/gerants/${gerantId}/reject-verification`, {
      method: 'PATCH',
      body: JSON.stringify({ rejection_reason: rejectionReason }),
    }),

  getReservations: (params?: { statut?: string; search?: string; page?: number; limit?: number }) => {
    const searchParams = new URLSearchParams();
    if (params?.statut) searchParams.set('statut', params.statut);
    if (params?.search) searchParams.set('search', params.search);
    if (params?.page) searchParams.set('page', String(params.page));
    if (params?.limit) searchParams.set('limit', String(params.limit));
    const qs = searchParams.toString();
    return adminRequest<AdminReservationsResponse>(`/admin/reservations${qs ? `?${qs}` : ''}`);
  },

  checkAvailability: (reservationId: string) =>
    adminRequest<{ statut: string; reason: string | null }>(`/admin/reservations/${reservationId}/check-availability`, {
      method: 'POST',
    }),

  /** Remboursements à surveiller : échecs, manuels requis, en vol. */
  getRefunds: (params?: { scope?: 'attention' | 'processing' | 'all'; limit?: number }) => {
    const searchParams = new URLSearchParams();
    if (params?.scope) searchParams.set('scope', params.scope);
    if (params?.limit) searchParams.set('limit', String(params.limit));
    const qs = searchParams.toString();
    return adminRequest<AdminRefundsResponse>(`/admin/refunds${qs ? `?${qs}` : ''}`);
  },

  retryRefund: (refundId: string) =>
    adminRequest<{ outcome: AdminRefundOutcome }>(`/admin/refunds/${refundId}/retry`, {
      method: 'POST',
    }),

  syncRefund: (refundId: string) =>
    adminRequest<{ refund: AdminRefundSyncResult }>(`/admin/refunds/${refundId}/sync`, {
      method: 'POST',
    }),

  /** Reversements aux gérants : ce qui est parti, en cours ou en échec. */
  getTaxiSettings: () =>
    adminRequest<{ settings: Array<{ market: string; price_per_km: number; currency: string; updated_at: string | null }> }>('/admin/taxi-settings'),

  updateTaxiSetting: (market: string, price_per_km: number) =>
    adminRequest<{ setting: { market: string; price_per_km: number; currency: string; updated_at: string | null } }>(`/admin/taxi-settings/${market}`, {
      method: 'PUT',
      body: JSON.stringify({ price_per_km }),
    }),

  getPayouts: (params?: { scope?: AdminPayoutScope; market?: string; limit?: number }) => {
    const searchParams = new URLSearchParams();
    if (params?.scope) searchParams.set('scope', params.scope);
    if (params?.market) searchParams.set('market', params.market);
    if (params?.limit) searchParams.set('limit', String(params.limit));
    const qs = searchParams.toString();
    return adminRequest<AdminPayoutsResponse>(`/admin/payouts${qs ? `?${qs}` : ''}`);
  },

  /** Remet un reversement en échec dans la file d'attente pawaPay. */
  retryPayout: (payoutId: string) =>
    adminRequest<{ payout: AdminPayout }>(`/admin/payouts/${payoutId}/retry`, {
      method: 'POST',
    }),

  getNotifications: () => adminRequest<AdminNotificationsResponse>('/admin/notifications'),

  markNotificationRead: (id: string) =>
    adminRequest<void>(`/admin/notifications/${id}/read`, { method: 'PATCH' }),

  getBanners: (market?: string, section?: string) => {
    const searchParams = new URLSearchParams();
    if (market) searchParams.set('market', market);
    if (section) searchParams.set('section', section);
    const qs = searchParams.toString();
    return adminRequest<AdminBanner[]>(`/public/banners${qs ? `?${qs}` : ''}`);
  },

  createBanner: (data: Omit<AdminBanner, 'id' | 'created_at'>) =>
    adminRequest<AdminBanner>('/admin/banners', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  updateBanner: (id: string, data: Partial<Omit<AdminBanner, 'id' | 'created_at'>>) =>
    adminRequest<AdminBanner>(`/admin/banners/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  deleteBanner: (id: string) =>
    adminRequest<void>(`/admin/banners/${id}`, { method: 'DELETE' }),

  // `include_past=1` donne accès aux événements passés ET à TOUS les marchés
  // (réservé au back-office : la route exige un token admin + la permission
  // evenements). Sans `market`, le back-office reçoit tous les événements.
  getEvents: () => adminRequest<AdminEvent[]>('/events?include_past=1'),

  createEvent: (data: Omit<AdminEvent, 'id' | 'created_at'>) =>
    adminRequest<AdminEvent>('/admin/events', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  updateEvent: (id: string, data: Partial<Omit<AdminEvent, 'id' | 'created_at'>>) =>
    adminRequest<AdminEvent>(`/admin/events/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  deleteEvent: (id: string) =>
    adminRequest<void>(`/admin/events/${id}`, { method: 'DELETE' }),

  // `market` est obligatoire : le GET /tourism exige ?market=CI|BJ (400 sinon).
  getDestinations: (market: string) =>
    adminRequest<AdminTourismPartition>(`/tourism?market=${market}`),

  createDestination: (data: Omit<AdminDestination, 'id' | 'created_at'>) =>
    adminRequest<AdminDestination>('/admin/tourism', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  updateDestination: (id: string, data: Partial<Omit<AdminDestination, 'id' | 'created_at'>>) =>
    adminRequest<AdminDestination>(`/admin/tourism/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  deleteDestination: (id: string) =>
    adminRequest<void>(`/admin/tourism/${id}`, { method: 'DELETE' }),

  // `market` est obligatoire : le GET /escapades exige ?market=CI|BJ (400 sinon).
  getEscapades: (market: string) =>
    adminRequest<AdminEscapade[]>(`/public/escapades?market=${market}`),

  createEscapade: (data: Omit<AdminEscapade, 'id' | 'created_at'>) =>
    adminRequest<AdminEscapade>('/admin/escapades', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  updateEscapade: (id: string, data: Partial<Omit<AdminEscapade, 'id' | 'created_at'>>) =>
    adminRequest<AdminEscapade>(`/admin/escapades/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  deleteEscapade: (id: string) =>
    adminRequest<void>(`/admin/escapades/${id}`, { method: 'DELETE' }),

  uploadFile: async (file: File): Promise<{ url: string; path: string }> => {
    const formData = new FormData();
    formData.append('file', file);
    const res = await fetch(`${API_BASE}/upload`, {
      method: 'POST',
      body: formData,
      // F4 : authentification par cookie HttpOnly (aucun Bearer côté navigateur).
      credentials: 'include',
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || 'Upload failed');
    }
    const data = await parseJsonBody<{ url: string; path: string }>(res);
    if (!data?.url) throw new Error('Upload failed: réponse vide');
    return { ...data, url: resolveMediaUrl(data.url) };
  },

  updateRoomPromoGroup: (roomId: string, data: { promo_group: string | null; promo_start?: string | null; promo_end?: string | null }) =>
    adminRequest<any>(`/admin/rooms/${roomId}/promo-group`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  // --- Payment providers (CinetPay / PawaPay) ---
  getPaymentProviders: () =>
    adminRequest<{ success: boolean; data: Array<{ provider: 'cinetpay' | 'pawapay'; hasConfig: boolean; lastUpdated: string | null; status: 'active' | 'inactive' | 'error' }> }>('/admin/payment-providers/providers'),

  getPaymentProviderConfig: (provider: 'cinetpay' | 'pawapay') =>
    adminRequest<{ success: boolean; data: Record<string, unknown> }>(`/admin/payment-providers/providers/${provider}`),

  savePaymentProviderConfig: (provider: 'cinetpay' | 'pawapay', config: Record<string, unknown>) =>
    adminRequest<{ success: boolean; message: string }>(`/admin/payment-providers/providers/${provider}`, {
      method: 'POST',
      body: JSON.stringify({ config }),
    }),

  testPaymentProviderConnection: (provider: 'cinetpay' | 'pawapay', config: Record<string, unknown>) =>
    adminRequest<{ success: boolean; data: { success: boolean; message?: string; details?: unknown } }>(`/admin/payment-providers/providers/${provider}/test`, {
      method: 'POST',
      body: JSON.stringify({ config }),
    }),

  deletePaymentProviderConfig: (provider: 'cinetpay' | 'pawapay') =>
    adminRequest<{ success: boolean; message: string }>(`/admin/payment-providers/providers/${provider}`, {
      method: 'DELETE',
    }),

  getPaymentProviderAudits: (provider?: 'cinetpay' | 'pawapay') =>
    adminRequest<{ success: boolean; data: Array<{ id: string; provider: string; action: string; actor_admin_id: string | null; details: any; created_at: string }> }>(
      `/admin/payment-providers/providers-audits${provider ? `?provider=${provider}` : ''}`
    ),

  // --- Distance / Google Maps (prix taxi) ---
  getGoogleMapsDistanceConfig: () =>
    adminRequest<{
      success: boolean;
      data: { enabled: boolean; apiKey: string; browserApiKey?: string; mobileApiKey?: string; iosApiKey?: string; timeoutMs: number };
    }>('/admin/distance-provider/google-maps'),

  saveGoogleMapsDistanceConfig: (config: {
    enabled: boolean;
    apiKey?: string;
    browserApiKey?: string;
    mobileApiKey?: string;
    iosApiKey?: string;
    timeoutMs?: number;
  }) =>
    adminRequest<{ success: boolean; message: string }>('/admin/distance-provider/google-maps', {
      method: 'PUT',
      body: JSON.stringify(config),
    }),

  testGoogleMapsDistanceConnection: (config?: { apiKey?: string; timeoutMs?: number }) =>
    adminRequest<{ success: boolean; data: { success: boolean; message: string; details?: unknown } }>(
      '/admin/distance-provider/google-maps/test',
      { method: 'POST', body: JSON.stringify(config || {}) }
    ),

  getOpenRouteServiceConfig: () =>
    adminRequest<{ success: boolean; data: { enabled: boolean; apiKey: string; timeoutMs: number; baseUrl: string; mode: 'off' | 'fallback' | 'primary_africa' } }>(
      '/admin/distance-provider/openrouteservice'
    ),
  saveOpenRouteServiceConfig: (config: { enabled: boolean; apiKey: string; timeoutMs: number; baseUrl: string; mode: 'off' | 'fallback' | 'primary_africa' }) =>
    adminRequest<{ success: boolean; message: string }>('/admin/distance-provider/openrouteservice', {
      method: 'PUT',
      body: JSON.stringify(config),
    }),
  testOpenRouteServiceConnection: (config?: { apiKey?: string; timeoutMs?: number; baseUrl?: string }) =>
    adminRequest<{ success: boolean; data: { success: boolean; message: string; details?: unknown } }>(
      '/admin/distance-provider/openrouteservice/test',
      { method: 'POST', body: JSON.stringify(config || {}) }
    ),

  getDistanceProviderMetrics: () =>
    adminRequest<{ success: boolean; data: any }>('/admin/distance-provider/metrics'),
};