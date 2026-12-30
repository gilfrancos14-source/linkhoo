/**
 * Back-office des remboursements.
 *
 * Objectif : rendre visibles les remboursements qui demandent une intervention
 * humaine (`failed`, `manual_required`, `processing` bloqué) et permettre de
 * les relancer sans risque de double débit.
 *
 * Règle de sécurité : ce service ne calcule JAMAIS de montant. Toute mutation
 * d'argent passe par `requestReservationRefund` (RPC `payment_request_refund`
 * verrouillée et plafonnée) et `payment_cancel_refund`. Un double clic ou deux
 * admins simultanés se heurtent donc au verrou SQL, pas à une estimation JS.
 */

import { dbAdmin } from '../../config/db';
import { PaymentServiceError } from '../errors';
import { getRefund } from '../pawapay/refunds';
import { CinetpayTransferConfigError } from '../cinetpay/transferConfig';
import {
  applyRefundProviderStatus,
  checkCinetpayRefundTransfer,
  requestPaymentRefund,
  requestReservationRefund,
  type RefundOutcome,
  type RefundProviderStatus,
  type RefundReason,
} from './refund';
import { requestTaxiMissionRefund } from '../../services/taxiRefund';

export type AdminRefundStatus =
  | 'requested'
  | 'processing'
  | 'succeeded'
  | 'failed'
  | 'manual_required'
  | 'canceled';

/** Groupe affiché dans le back-office. */
export type AdminRefundScope = 'attention' | 'processing' | 'all';

export interface AdminRefundReservation {
  clientName: string | null;
  clientEmail: string | null;
  roomTitle: string | null;
  dateDebut: string | null;
  dateFin: string | null;
  statut: string | null;
  paymentStatus: string | null;
}

export interface AdminRefundMission {
  clientName: string | null;
  clientPhone: string | null;
  clientEmail: string | null;
  status: string | null;
  pickupAddress: string | null;
  destinationAddress: string | null;
  price: number | null;
}

export interface AdminRefund {
  id: string;
  paymentId: string;
  reservationId: string | null;
  missionId: string | null;
  status: AdminRefundStatus;
  amount: number;
  currency: string;
  reason: string;
  reasonDetails: string | null;
  providerStatus: string | null;
  /** Un identifiant provider existe : la relance peut aboutir. */
  hasProviderRefund: boolean;
  /** Le paiement source a un `provider_payment_id` : pawaPay peut rembourser. */
  hasProviderPayment: boolean;
  requestedAt: string;
  updatedAt: string;
  reservation: AdminRefundReservation | null;
  mission: AdminRefundMission | null;
}

export interface AdminRefundCounts {
  failed: number;
  manual_required: number;
  processing: number;
  total: number;
}

export interface ListAdminRefundsResult {
  items: AdminRefund[];
  counts: AdminRefundCounts;
}

export interface ListAdminRefundsInput {
  scope?: AdminRefundScope;
  limit?: number;
}

export interface SyncAdminRefundResult {
  status: AdminRefundStatus;
  synced: boolean;
  reason?: string;
}

const REFUND_COLUMNS =
  'id, payment_id, reservation_id, mission_id, amount, currency, reason, reason_details, status, provider_refund_id, provider_status, requested_at, updated_at';

/** Statuts affichés par le panneau (y compris le suivi des remboursements en vol). */
const PANEL_STATUSES = ['failed', 'manual_required', 'processing'] as const;

const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 50;

interface RefundRow {
  id: string;
  payment_id: string;
  reservation_id: string | null;
  mission_id: string | null;
  amount: number | string;
  currency: string;
  reason: string;
  reason_details: string | null;
  status: AdminRefundStatus;
  provider_refund_id: string | null;
  provider_status: string | null;
  requested_at: string;
  updated_at: string;
}

interface PaymentRow {
  id: string;
  reservation_id: string | null;
  mission_id: string | null;
  provider_payment_id: string | null;
  provider: string | null;
  status: string;
}

interface MissionRow {
  id: string;
  client_id: string | null;
  status: string | null;
  pickup_address: string | null;
  destination_address: string | null;
  price: number | string | null;
}

interface ClientContactRow {
  id: string;
  nom: string | null;
  prenom: string | null;
  telephone: string | null;
  email: string | null;
}

interface ReservationRow {
  id: string;
  client_name: string | null;
  client_email: string | null;
  room_title: string | null;
  date_debut: string | null;
  date_fin: string | null;
  statut: string | null;
  payment_status: string | null;
}

async function fetchRefundRow(paymentRefundId: string): Promise<RefundRow | null> {
  const { data, error } = await dbAdmin
    .from('payment_refunds')
    .select(REFUND_COLUMNS)
    .eq('id', paymentRefundId)
    .maybeSingle();
  if (error) throw error;
  return (data as RefundRow | null) ?? null;
}

async function fetchPaymentRow(paymentId: string): Promise<PaymentRow | null> {
  const { data, error } = await dbAdmin
    .from('payments')
    .select('id, reservation_id, mission_id, provider_payment_id, provider, status')
    .eq('id', paymentId)
    .maybeSingle();
  if (error) throw error;
  return (data as PaymentRow | null) ?? null;
}

function mapScopeFilter(scope: AdminRefundScope): (status: AdminRefundStatus) => boolean {
  if (scope === 'processing') return (status) => status === 'processing';
  if (scope === 'all') return () => true;
  return (status) => status === 'failed' || status === 'manual_required';
}

/**
 * Liste les remboursements à surveiller.
 *
 * `scope` filtre l'affichage, mais les compteurs portent toujours sur les trois
 * statuts « à surveiller » : le badge du panneau reste juste quel que soit
 * l'onglet ouvert.
 */
export async function listAdminRefunds(
  input: ListAdminRefundsInput = {},
): Promise<ListAdminRefundsResult> {
  const scope = input.scope ?? 'attention';
  const limit = Math.min(Math.max(input.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);

  const { data: countRows, error: countError } = await dbAdmin
    .from('payment_refunds')
    .select('status')
    .in('status', [...PANEL_STATUSES]);
  if (countError) throw countError;

  const counts: AdminRefundCounts = {
    failed: 0,
    manual_required: 0,
    processing: 0,
    total: 0,
  };
  for (const row of (countRows as { status: AdminRefundStatus }[] | null) ?? []) {
    if (row.status === 'failed') counts.failed += 1;
    else if (row.status === 'manual_required') counts.manual_required += 1;
    else if (row.status === 'processing') counts.processing += 1;
  }
  counts.total = counts.failed + counts.manual_required + counts.processing;

  const { data: refundRows, error: refundError } = await dbAdmin
    .from('payment_refunds')
    .select(REFUND_COLUMNS)
    .in('status', [...PANEL_STATUSES])
    .order('updated_at', { ascending: false })
    .limit(limit);
  if (refundError) throw refundError;

  const refunds = ((refundRows as RefundRow[] | null) ?? []).filter((row) =>
    mapScopeFilter(scope)(row.status),
  );

  const paymentIds = [...new Set(refunds.map((row) => row.payment_id))];
  const paymentsById = new Map<string, PaymentRow>();
  if (paymentIds.length > 0) {
    const { data: paymentRows, error: paymentError } = await dbAdmin
      .from('payments')
      .select('id, reservation_id, mission_id, provider_payment_id, status')
      .in('id', paymentIds);
    if (paymentError) throw paymentError;
    for (const payment of (paymentRows as PaymentRow[] | null) ?? []) {
      paymentsById.set(payment.id, payment);
    }
  }

  const reservationIds = [
    ...new Set(
      refunds
        .map((row) => row.reservation_id ?? paymentsById.get(row.payment_id)?.reservation_id ?? null)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const reservationsById = new Map<string, ReservationRow>();
  if (reservationIds.length > 0) {
    const { data: reservationRows, error: reservationError } = await dbAdmin
      .from('reservations')
      .select(
        'id, client_name, client_email, room_title, date_debut, date_fin, statut, payment_status',
      )
      .in('id', reservationIds);
    if (reservationError) throw reservationError;
    for (const reservation of (reservationRows as ReservationRow[] | null) ?? []) {
      reservationsById.set(reservation.id, reservation);
    }
  }

  const missionIds = [
    ...new Set(
      refunds
        .map((row) => row.mission_id ?? paymentsById.get(row.payment_id)?.mission_id ?? null)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const missionsById = new Map<string, MissionRow>();
  const clientsById = new Map<string, ClientContactRow>();
  if (missionIds.length > 0) {
    const { data: missionRows, error: missionError } = await dbAdmin
      .from('missions')
      .select('id, client_id, status, pickup_address, destination_address, price')
      .in('id', missionIds);
    if (missionError) throw missionError;
    for (const mission of (missionRows as MissionRow[] | null) ?? []) {
      missionsById.set(mission.id, mission);
    }

    const clientIds = [
      ...new Set(
        [...missionsById.values()]
          .map((mission) => mission.client_id)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    if (clientIds.length > 0) {
      const { data: clientRows, error: clientError } = await dbAdmin
        .from('clients')
        .select('id, nom, prenom, telephone, email')
        .in('id', clientIds);
      if (clientError) throw clientError;
      for (const client of (clientRows as ClientContactRow[] | null) ?? []) {
        clientsById.set(client.id, client);
      }
    }
  }

  const items: AdminRefund[] = refunds.map((row) => {
    const payment = paymentsById.get(row.payment_id);
    const reservationId = row.reservation_id ?? payment?.reservation_id ?? null;
    const reservation = reservationId ? reservationsById.get(reservationId) : undefined;
    const missionId = row.mission_id ?? payment?.mission_id ?? null;
    const mission = missionId ? missionsById.get(missionId) : undefined;
    const client = mission?.client_id ? clientsById.get(mission.client_id) : undefined;
    return {
      id: row.id,
      paymentId: row.payment_id,
      reservationId,
      missionId,
      status: row.status,
      amount: Number(row.amount),
      currency: row.currency,
      reason: row.reason,
      reasonDetails: row.reason_details,
      providerStatus: row.provider_status,
      hasProviderRefund: Boolean(row.provider_refund_id),
      hasProviderPayment: Boolean(payment?.provider_payment_id),
      requestedAt: row.requested_at,
      updatedAt: row.updated_at,
      reservation: reservation
        ? {
            clientName: reservation.client_name,
            clientEmail: reservation.client_email,
            roomTitle: reservation.room_title,
            dateDebut: reservation.date_debut,
            dateFin: reservation.date_fin,
            statut: reservation.statut,
            paymentStatus: reservation.payment_status,
          }
        : null,
      mission: mission
        ? {
            clientName:
              `${client?.prenom ?? ''} ${client?.nom ?? ''}`.trim() || null,
            clientPhone: client?.telephone ?? null,
            clientEmail: client?.email ?? null,
            status: mission.status,
            pickupAddress: mission.pickup_address,
            destinationAddress: mission.destination_address,
            price: mission.price === null || mission.price === undefined ? null : Number(mission.price),
          }
        : null,
    };
  });

  return { items, counts };
}

/** Motifs qu'un administrateur peut invoquer pour initier un remboursement. */
export type AdminRefundReason = Extract<RefundReason, 'dispute' | 'goodwill' | 'other'>;

export const ADMIN_REFUND_REASONS: readonly AdminRefundReason[] = [
  'dispute',
  'goodwill',
  'other',
];

export interface CreateAdminRefundInput {
  /** Cible : exactement un des trois identifiants doit être fourni. */
  paymentId?: string;
  reservationId?: string;
  missionId?: string;
  /** Montant partiel optionnel (borné au restant remboursable par la RPC). */
  amount?: number;
  reason: AdminRefundReason;
  reasonDetails?: string | null;
}

/**
 * Initie un remboursement depuis le back-office (litige, geste commercial…).
 *
 * Aucune retenue d'annulation n'est appliquée : seuls les services existants
 * (`requestPaymentRefund` / `requestReservationRefund` /
 * `requestTaxiMissionRefund`) sont appelés et la RPC verrouillée
 * `payment_request_refund` plafonne le montant au restant remboursable. Un
 * double clic ou deux admins simultanés se heurtent donc au verrou SQL.
 */
export async function createAdminRefund(
  input: CreateAdminRefundInput,
  adminId: string,
): Promise<RefundOutcome> {
  if (!ADMIN_REFUND_REASONS.includes(input.reason)) {
    throw new PaymentServiceError(
      'REFUND_REASON_INVALID',
      'Motif de remboursement non autorisé depuis le back-office.',
      400,
    );
  }

  const targets = [input.paymentId, input.reservationId, input.missionId].filter(
    (value): value is string => Boolean(value),
  );
  if (targets.length !== 1) {
    throw new PaymentServiceError(
      'REFUND_TARGET_INVALID',
      'Indiquez exactement un identifiant : paiement, réservation ou mission.',
      400,
    );
  }

  if (
    input.amount !== undefined &&
    (!Number.isFinite(input.amount) || !Number.isInteger(input.amount) || input.amount <= 0)
  ) {
    throw new PaymentServiceError(
      'REFUND_AMOUNT_INVALID',
      'Le montant doit être un entier strictement positif.',
      400,
    );
  }

  const requestedBy = `admin:${adminId}`;
  const reasonDetails = input.reasonDetails?.trim() || null;

  if (input.reservationId) {
    return requestReservationRefund({
      reservationId: input.reservationId,
      amount: input.amount,
      reason: input.reason,
      reasonDetails,
      requestedBy,
    });
  }

  if (input.missionId) {
    return requestTaxiMissionRefund(input.missionId, {
      amount: input.amount,
      reason: input.reason,
      reasonDetails,
      requestedBy,
    });
  }

  const paymentId = input.paymentId as string;
  const payment = await fetchPaymentRow(paymentId);
  if (!payment) {
    throw new PaymentServiceError('PAYMENT_NOT_FOUND', 'Paiement introuvable.', 404);
  }
  if (payment.status !== 'succeeded') {
    throw new PaymentServiceError(
      'PAYMENT_NOT_REFUNDABLE',
      "Le paiement source n'est pas remboursable.",
      409,
      { paymentStatus: payment.status },
    );
  }

  return requestPaymentRefund({
    paymentId,
    amount: input.amount,
    reason: input.reason,
    reasonDetails,
    requestedBy,
    applyCancellationFee: false,
  });
}

/**
 * Relance un remboursement échoué.
 *
 * - `failed` : le montant a déjà été rendu à la réservation par
 *   `payment_cancel_refund`, une nouvelle demande est possible.
 * - `manual_required` : l'ancienne ligne réserve encore le montant, il faut la
 *   libérer d'abord, sinon la RPC refuse pour dépassement.
 */
export async function retryAdminRefund(
  paymentRefundId: string,
  adminId: string,
): Promise<RefundOutcome> {
  const refund = await fetchRefundRow(paymentRefundId);
  if (!refund) {
    throw new PaymentServiceError('REFUND_NOT_FOUND', 'Remboursement introuvable.', 404);
  }
  if (refund.status === 'succeeded') {
    throw new PaymentServiceError(
      'REFUND_ALREADY_SUCCEEDED',
      'Ce remboursement a déjà abouti.',
      400,
    );
  }
  if (refund.status !== 'failed' && refund.status !== 'manual_required') {
    throw new PaymentServiceError(
      'REFUND_IN_FLIGHT',
      'Ce remboursement est encore en cours : utilisez « Vérifier ».',
      409,
      { status: refund.status },
    );
  }

  const payment = await fetchPaymentRow(refund.payment_id);
  if (!payment || payment.status !== 'succeeded') {
    throw new PaymentServiceError(
      'PAYMENT_NOT_REFUNDABLE',
      "Le paiement source n'est plus remboursable.",
      409,
      { paymentStatus: payment?.status ?? null },
    );
  }
  if (!payment.provider_payment_id) {
    throw new PaymentServiceError(
      'REFUND_MANUAL_REQUIRED',
      "Paiement sans identifiant provider : remboursement manuel requis.",
      409,
    );
  }

  const missionId = refund.mission_id ?? payment.mission_id ?? null;
  const reservationId = refund.reservation_id ?? payment.reservation_id ?? null;
  if (!missionId && !reservationId) {
    throw new PaymentServiceError(
      'PAYMENT_NOT_REFUNDABLE',
      "Ce remboursement n'est rattaché à aucune réservation ni mission.",
      409,
    );
  }

  if (refund.status === 'manual_required') {
    const { error } = await dbAdmin.rpc('payment_cancel_refund', {
      p_refund_id: refund.id,
    });
    if (error) {
      if (error.message?.includes('REFUND_ALREADY_COMPLETED')) {
        return {
          requested: false,
          status: 'succeeded',
          refundId: null,
          reason: 'already_refunded',
        };
      }
      throw new PaymentServiceError(
        'PAYMENT_REFUND_FAILED',
        `Impossible de libérer l'ancien remboursement : ${error.message}`,
        500,
      );
    }
  }

  const outcome = missionId
    ? await requestTaxiMissionRefund(missionId, {
        reason: refund.reason as RefundReason,
        reasonDetails: refund.reason_details,
        requestedBy: `admin:${adminId}`,
      })
    : await requestReservationRefund({
        reservationId: reservationId as string,
        reason: refund.reason as RefundReason,
        reasonDetails: refund.reason_details,
        requestedBy: `admin:${adminId}`,
      });

  // Une nouvelle demande (ou un remboursement déjà vivant) remplace cette
  // tentative : marquer l'ancienne ligne « annulée » évite qu'elle reste
  // éternellement dans « Remboursements à traiter » et qu'on la relance en
  // boucle. L'historique de la nouvelle ligne porte l'action admin.
  if (outcome.refundId || outcome.reason === 'already_refunded') {
    const { error: supersedeError } = await dbAdmin
      .from('payment_refunds')
      .update({
        status: 'canceled',
        provider_status: 'superseded_by_retry',
        updated_at: new Date().toISOString(),
      })
      .eq('id', refund.id);
    if (supersedeError) {
      console.warn('[refund-admin] impossible de marquer la ligne remplacée', {
        refundId: refund.id,
        error: supersedeError.message,
      });
    }
  }

  return outcome;
}

/**
 * Relit l'état réel d'un remboursement chez pawaPay et applique la même
 * transition que le webhook. Utile quand un webhook a été perdu.
 */
export async function syncAdminRefund(
  paymentRefundId: string,
): Promise<SyncAdminRefundResult> {
  const refund = await fetchRefundRow(paymentRefundId);
  if (!refund) {
    throw new PaymentServiceError('REFUND_NOT_FOUND', 'Remboursement introuvable.', 404);
  }
  if (refund.status === 'succeeded') {
    return { status: 'succeeded', synced: false };
  }
  if (!refund.provider_refund_id) {
    await dbAdmin
      .from('payment_refunds')
      .update({
        status: 'manual_required',
        provider_status: 'missing_provider_refund',
        updated_at: new Date().toISOString(),
      })
      .eq('id', refund.id);
    return { status: 'manual_required', synced: true, reason: 'missing_provider_refund' };
  }

  const payment = await fetchPaymentRow(refund.payment_id);
  const refundProvider = String(payment?.provider ?? '').toLowerCase();

  if (refundProvider === 'cinetpay') {
    let check;
    try {
      check = await checkCinetpayRefundTransfer(refund.provider_refund_id);
    } catch (error) {
      if (error instanceof CinetpayTransferConfigError) {
        throw new PaymentServiceError(
          'PAYMENT_REFUND_SYNC_FAILED',
          'Configuration CinetPay indisponible pour la synchronisation.',
          503,
        );
      }
      throw error;
    }

    if (check.outcome === 'not_found') {
      await dbAdmin
        .from('payment_refunds')
        .update({
          status: 'manual_required',
          provider_status: 'provider_not_found',
          updated_at: new Date().toISOString(),
        })
        .eq('id', refund.id);
      const refreshedNotFound = await fetchRefundRow(refund.id);
      return {
        status: refreshedNotFound?.status ?? 'manual_required',
        synced: true,
        reason: 'provider_not_found',
      };
    }

    const mapped: RefundProviderStatus =
      check.outcome === 'succeeded'
        ? 'COMPLETED'
        : check.outcome === 'failed'
          ? 'REJECTED'
          : 'ACCEPTED';
    await applyRefundProviderStatus(refund.id, mapped, check.providerTransferId);

    const refreshed = await fetchRefundRow(refund.id);
    return { status: refreshed?.status ?? 'processing', synced: true };
  }

  const provider = await getRefund(refund.provider_refund_id);
  const mapped: RefundProviderStatus =
    provider.status === 'COMPLETED'
      ? 'COMPLETED'
      : provider.status === 'REJECTED'
        ? 'REJECTED'
        : provider.status === 'FAILED'
          ? 'FAILED'
          : 'ACCEPTED';

  await applyRefundProviderStatus(refund.id, mapped);

  const refreshed = await fetchRefundRow(refund.id);
  return { status: refreshed?.status ?? 'processing', synced: true };
}
