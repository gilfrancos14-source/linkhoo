import { Router, Request, Response, NextFunction } from 'express';
import { randomUUID } from 'crypto';
import { dbAdmin } from '../config/db';
import { publishNotificationChanged } from '../utils/realtime';
import { requireClerkAuth, requireClerkOrAdminAuth } from '../middleware/clerkAuth';
import { idParamsSchema } from '../validations/common';
import { createClientLimiter } from '../utils/rateLimiters';
import { isGerantUser } from '../utils/gerantAccess';
import { hideClientPhone } from '../utils/clientIdentity';
import { isPremiumActive } from '../utils/premium';
import { fetchAllRows } from '../utils/fetchAll';
import { unitFromPriceUnit } from '../utils/duration';
import { promoTotals, type PromoRoom } from '../utils/promo';
import { RESERVATION_COLUMNS } from '../utils/selects';
import {
  CANCELLATION_TOO_LATE_MESSAGE,
  canCancelReservation,
  cancellationDeadlineIso,
} from '../payments/cancellation';
import {
  NO_SHOW_TOO_EARLY_MESSAGE,
  canMarkNoShow,
  noShowEligibleAtIso,
} from '../payments/noShow';
import {
  RESERVATION_DATE_IN_PAST_MESSAGE,
  clientReservationQuerySchema,
  reservationCheckQuerySchema,
  reservationCreateSchema,
  reservationPaymentConfirmSchema,
  reservationReasonSchema,
  reservationStatusSchema,
} from '../validations/reservation';
import { PawapayConfigError } from '../payments/pawapay/config';
import { CinetpayConfigError } from '../payments/cinetpay/config';
import { CinetpayApiError } from '../payments/cinetpay/client';
import { PaymentServiceError } from '../payments/errors';
import { PawapayApiError } from '../payments/pawapay/client';
import { startBookingPayment, confirmBookingPayment } from '../payments/service/booking';
import { requestReservationRefund } from '../payments/service/refund';
import type { RefundOutcome } from '../payments/service/refund';
import {
  notifyClient,
  notifyClientReservationDecision,
} from '../services/clientNotifications';

const router = Router();
/** Surface publique : lectures uniquement (calcul de disponibilité). */
export const publicRouter = Router();
/** Surface client (`/api/client/reservations`) : acteur déjà résolu par la surface. */
export const clientRouter = Router();
/** Surface g�rant (`/api/gerant/reservations`) : acteur d�j� r�solu par la surface. */
export const gerantRouter = Router();
const clientLimiter = createClientLimiter({ prefix: 'reservations' });
const reserveLimiter = createClientLimiter({ limit: 10, prefix: 'reservations-create' });
const paymentLimiter = createClientLimiter({ limit: 30, prefix: 'reservations-payment' });

interface BookingPaymentPayload {
  state: 'checkout' | 'paid';
  reference?: string;
  checkout_url?: string;
  amount?: number;
  currency?: string;
  amount_xof?: number;
  expires_at?: string;
}

async function withBookingPayment<T extends { id: string }>(
  reservation: T,
): Promise<T & { payment: BookingPaymentPayload | null }> {
  try {
    const start = await startBookingPayment(reservation.id);
    if (start.state === 'checkout') {
      return {
        ...reservation,
        payment: {
          state: 'checkout',
          reference: start.session.reference,
          checkout_url: start.session.checkoutUrl,
          amount: start.session.amount,
          currency: start.session.currency,
          amount_xof: start.session.amountXof,
          expires_at: start.session.expiresAt,
        },
      };
    }
    if (start.state === 'paid') {
      return {
        ...reservation,
        payment: { state: 'paid', reference: start.reference ?? undefined },
      };
    }
    return { ...reservation, payment: null };
  } catch (error) {
    console.error(
      '[reservations] paiement indisponible:',
      error instanceof Error ? error.message : error,
    );
    return { ...reservation, payment: null };
  }
}

/**
 * Demande un remboursement pawaPay si la réservation a été encaissée.
 *
 * Les erreurs sont absorbées : une annulation ne doit pas échouer parce que le
 * remboursement est temporairement indisponible. Le job de réconciliation
 * reprendra l'état réel.
 */
export interface RefundSummary {
  readonly state: 'none' | 'requested' | 'processing' | 'succeeded' | 'failed' | 'manual_required';
  readonly reason?: string;
  readonly requested: boolean;
  readonly status: string | null;
  readonly refundId: string | null;
  readonly details?: string;
}

function summarizeReservationRefund(outcome: RefundOutcome): RefundSummary {
  if (outcome.requested) {
    return {
      state: (outcome.status ?? 'requested') as RefundSummary['state'],
      ...(outcome.reason ? { reason: outcome.reason } : {}),
      requested: true,
      status: outcome.status,
      refundId: outcome.refundId,
      ...(outcome.details ? { details: outcome.details } : {}),
    };
  }
  if (outcome.reason === 'already_refunded') {
    return {
      state: 'succeeded',
      reason: 'already_refunded',
      requested: false,
      status: outcome.status ?? 'succeeded',
      refundId: outcome.refundId,
    };
  }
  return {
    state: outcome.reason === 'not_paid' ? 'none' : 'failed',
    ...(outcome.reason ? { reason: outcome.reason } : {}),
    requested: false,
    status: outcome.status,
    refundId: outcome.refundId,
    ...(outcome.details ? { details: outcome.details } : {}),
  };
}

async function refundIfPaid(
  reservation: { id: string; payment_status?: string | null },
  reason: 'client_cancellation' | 'gerant_refusal' | 'gerant_cancellation',
  requestedBy: string,
): Promise<RefundSummary | null> {
  const status = reservation.payment_status ?? 'unpaid';
  if (!['paid', 'deposit_paid', 'partially_refunded'].includes(status)) return null;

  try {
    const outcome = await requestReservationRefund({
      reservationId: reservation.id,
      reason,
      requestedBy,
    });
    if (outcome.reason && outcome.reason !== 'already_refunded') {
      console.warn(
        `[reservations] remboursement ${reservation.id}: ${outcome.reason}`,
        outcome.details ?? '',
      );
    }
    return summarizeReservationRefund(outcome);
  } catch (error) {
    console.error(
      `[reservations] remboursement ${reservation.id} impossible:`,
      error instanceof Error ? error.message : error,
    );
    return {
      state: 'failed',
      reason: 'refund_request_failed',
      requested: false,
      status: null,
      refundId: null,
    };
  }
}

function sendPaymentError(res: Response, err: unknown): boolean {
  if (err instanceof PaymentServiceError) {
    res.status(err.status).json({ error: err.message, code: err.code, ...err.details });
    return true;
  }
  if (err instanceof PawapayConfigError) {
    console.error(`[reservations] pawaPay non configuré : ${err.code}`);
    res.status(503).json({ error: 'Paiement indisponible', code: err.code });
    return true;
  }
  if (err instanceof CinetpayConfigError) {
    console.error(`[reservations] CinetPay non configuré : ${err.code}`);
    res.status(503).json({ error: 'Paiement indisponible', code: err.code });
    return true;
  }
  if (err instanceof CinetpayApiError) {
    console.error(`[reservations] erreur CinetPay : ${err.message} (${err.statusCode || 'réseau'})`);
    res.status(502).json({
      error: 'Le prestataire de paiement est momentanément indisponible.',
      code: 'CINETPAY_ERROR',
    });
    return true;
  }
  if (err instanceof PawapayApiError) {
    console.error(`[reservations] erreur pawaPay : ${err.message} (${err.statusCode || 'réseau'})`);
    res.status(502).json({
      error: 'Le prestataire de paiement est momentanément indisponible.',
      code: 'PAWAPAY_ERROR',
    });
    return true;
  }
  return false;
}

/** Email du profil client authentifié : source de vérité pour les réservations. */
async function resolveClientEmail(clerkUserId: string): Promise<string | null> {
  const { data, error } = await dbAdmin
    .from('clients')
    .select('email')
    .eq('clerk_user_id', clerkUserId)
    .maybeSingle();
  if (error) throw error;
  return data?.email ?? null;
}

// Aligné sur expire_stale_pending_reservations (migration 0042) et le job
// expireStalePending : une demande en attente non traitée expire après 24 h.
// (Ne pas confondre avec PAID_PENDING_TTL_MS = 48 h, réservé aux demandes
// payées mais non confirmées, cf. expirePaidPending.ts.)
export const PENDING_TTL_MS = 24 * 60 * 60 * 1000;

async function expireStalePending(roomId: string): Promise<void> {
  const cutoff = new Date(Date.now() - PENDING_TTL_MS).toISOString();
  const { error } = await dbAdmin
    .from('reservations')
    .update({ statut: 'annulee', responded_at: new Date().toISOString() })
    .eq('room_id', roomId)
    .eq('statut', 'en_attente')
    .in('payment_status', ['unpaid', 'failed'])
    .lt('created_at', cutoff);
  if (error) console.error('[reservations] expireStalePending échoué:', error.message);
}

async function insertReservationEvent(input: {
  reservationId: string;
  eventType: string;
  actor: string | null;
  meta?: Record<string, unknown>;
}): Promise<void> {
  try {
    await dbAdmin.from('reservation_events').insert({
      reservation_id: input.reservationId,
      event_type: input.eventType,
      actor: input.actor,
      meta: input.meta ?? {},
    });
  } catch (error) {
    // Table créée par migration P1.9 : ne pas bloquer la décision métier si
    // l'écriture de l'événement échoue (ex. migration pas encore appliquée).
    console.warn('[reservations] insert reservation_event échoué:', {
      reservationId: input.reservationId,
      eventType: input.eventType,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

const listGerantReservations = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const authUserId = req.actor?.clerkUserId ?? req.auth?.userId;
    if (!authUserId) {
      return res.status(401).json({ error: 'Non autorisé' });
    }

    if (!(await isGerantUser(authUserId))) {
      return res.status(403).json({ error: 'Profil gérant introuvable' });
    }

    const roomIds = await fetchAllRows<{ id: string }>((from, to) =>
      dbAdmin
        .from('rooms')
        .select('id')
        .eq('gerant_id', authUserId)
        .order('id', { ascending: true })
        .range(from, to));

    const ids = roomIds.map((r) => r.id);
    if (ids.length === 0) {
      return res.json([]);
    }

    const data = await fetchAllRows<any>((from, to) =>
      dbAdmin
        .from('reservations')
        .select(RESERVATION_COLUMNS)
        .in('room_id', ids)
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
        .range(from, to));
    // Le gérant ne reçoit jamais le numéro du client.
    res.json((data ?? []).map(hideClientPhone));
  } catch (err) {
    next(err);
  }
};

router.get('/', requireClerkAuth, listGerantReservations);
gerantRouter.get('/', listGerantReservations);

const listClientReservations = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const authUserId = req.actor?.clerkUserId ?? req.auth?.userId;
    if (!authUserId) return res.status(401).json({ error: 'Non autorisé' });

    const rawView = req.query.view;
    if (rawView !== undefined && rawView !== 'full' && rawView !== 'summary') {
      return res.status(400).json({ error: 'Vue de réservations invalide' });
    }

    const { data: client } = await dbAdmin
      .from('clients')
      .select('email')
      .eq('clerk_user_id', authUserId)
      .maybeSingle();
    if (!client) return res.json([]);

    if (rawView === 'summary') {
      const data = await fetchAllRows<any>((from, to) =>
        dbAdmin
          .from('reservations')
          .select('id, room_title, date_debut, date_fin, montant, duree_nombre, duree_unite, statut, created_at, payment_status, paid_at, refunded_amount')
          .eq('client_email', client.email)
          .order('created_at', { ascending: false })
          .order('id', { ascending: true })
          .range(from, to));
      return res.json(data);
    }

    const data = await fetchAllRows<any>((from, to) =>
      dbAdmin
        .from('reservations')
        .select('id, room_id, room_title, date_debut, date_fin, montant, duree_nombre, duree_unite, statut, created_at, responded_at, payment_status, paid_at, refunded_amount, room:rooms(img, alt, description)')
        .eq('client_email', client.email)
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
        .range(from, to));
    // La date limite d'annulation est calculée ici (et pas dans le front) :
    // c'est une règle métier, elle ne doit pas exister en double.
    res.json(
      ((data ?? []) as any[]).map((row) => ({
        ...row,
        cancellation_deadline: cancellationDeadlineIso(row.date_debut),
      })),
    );
  } catch (err) {
    next(err);
  }
};

router.get('/mine', requireClerkAuth, listClientReservations);
clientRouter.get('/', listClientReservations);

router.get('/client', requireClerkAuth, clientLimiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const authUserId = req.auth?.userId;
    if (!authUserId) return res.status(401).json({ error: 'Non autorisé' });

    const { data: client } = await dbAdmin
      .from('clients')
      .select('email')
      .eq('clerk_user_id', authUserId)
      .maybeSingle();
    if (!client) return res.json([]);

    const parsedQuery = clientReservationQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      return res.status(400).json({ error: 'Adresse email invalide' });
    }
    if (
      parsedQuery.data.email &&
      parsedQuery.data.email.toLowerCase() !== client.email.toLowerCase()
    ) {
      return res.status(403).json({ error: 'Non autorisé' });
    }

    const data = await fetchAllRows<any>((from, to) =>
      dbAdmin
        .from('reservations')
        .select('id, room_title, date_debut, date_fin, montant, duree_nombre, duree_unite, statut, created_at, payment_status, paid_at, refunded_amount')
        .eq('client_email', client.email)
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
        .range(from, to));
    res.json(data);
  } catch (err) {
    next(err);
  }
});

const createReservation = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedBody = reservationCreateSchema.safeParse(req.body);
    if (!parsedBody.success) {
      const dateInPast = parsedBody.error.issues.some(
        (issue) =>
          issue.path[0] === 'date_debut' && issue.message === RESERVATION_DATE_IN_PAST_MESSAGE,
      );
      if (dateInPast) {
        return res.status(400).json({
          error: RESERVATION_DATE_IN_PAST_MESSAGE,
          code: 'DATE_IN_PAST',
        });
      }
      return res.status(400).json({ error: 'Données de réservation invalides' });
    }

    const authUserId = req.actor?.clerkUserId ?? req.auth?.userId;
    if (!authUserId) return res.status(401).json({ error: 'Non autorisé' });

    // Le client est identifié par son compte Clerk, jamais par le champ
    // `client_email` du formulaire (sinon n'importe qui réserverait au nom d'un
    // tiers et polluerait son compte / bloquerait son calendrier).
    const clientEmail = await resolveClientEmail(authUserId);
    if (!clientEmail) {
      return res.status(403).json({ error: 'Profil client introuvable' });
    }
    parsedBody.data.client_email = clientEmail.toLowerCase();
    const isOwnReservation = (row: { client_email?: unknown } | null | undefined): boolean =>
      String(row?.client_email ?? '').toLowerCase() === clientEmail.toLowerCase();

    await expireStalePending(parsedBody.data.room_id);

    const clientKey = parsedBody.data.client_key;
    if (clientKey) {
      const { data: replayed, error: replayError } = await dbAdmin
        .from('reservations')
        .select(RESERVATION_COLUMNS)
        .eq('client_key', clientKey)
        .maybeSingle();
      if (replayError) throw replayError;
      if (replayed) {
        // `client_key` ne doit jamais servir à lire la réservation d'un tiers :
        // même réponse qu'une clé inconnue si le propriétaire diffère.
        if (!isOwnReservation(replayed as { client_email?: unknown })) {
          return res.status(404).json({ error: 'Réservation introuvable' });
        }
        return res.status(200).json(await withBookingPayment(replayed as { id: string }));
      }
    }

    const { data: room, error: roomError } = await dbAdmin
      .from('rooms')
      .select('id, disponible, title, price_num, price_unit, gerant_id, promo_group, promo_start, promo_end, promo_min_nights, promo_max_nights')
      .eq('id', parsedBody.data.room_id)
      .maybeSingle();
    if (roomError) throw roomError;
    if (!room) return res.status(404).json({ error: 'Chambre introuvable' });
    if (!room.disponible) return res.status(409).json({ error: 'Cette chambre n\'est plus disponible' });

    const expectedUnit = unitFromPriceUnit(room.price_unit);
    if (parsedBody.data.duree_unite !== expectedUnit) {
      return res.status(400).json({ error: `Cette chambre est facturée ${room.price_unit}` });
    }

    const totals = promoTotals(room as unknown as PromoRoom, parsedBody.data.duree_nombre);
    const montant = totals.total;

    const reservationId = randomUUID();
    const { data: rpcRows, error: rpcError } = await dbAdmin.rpc('create_reservation_checked', {
      p_id: reservationId,
      p_client_name: parsedBody.data.client_name,
      p_client_email: parsedBody.data.client_email,
      p_client_phone: parsedBody.data.client_phone,
      p_room_id: parsedBody.data.room_id,
      p_room_title: room.title,
      p_date_debut: parsedBody.data.date_debut,
      p_date_fin: parsedBody.data.date_fin,
      p_montant: montant,
      p_duree_nombre: parsedBody.data.duree_nombre,
      p_duree_unite: parsedBody.data.duree_unite,
      p_client_key: clientKey ?? null,
    });
    if (rpcError) {
      const msg = rpcError.message || '';
      if (msg.includes('DATE_CONFLICT')) {
        return res.status(409).json({ error: 'Ces dates ne sont pas disponibles pour cette chambre' });
      }
      if (msg.includes('DATE_IN_PAST')) {
        return res.status(409).json({
          error: RESERVATION_DATE_IN_PAST_MESSAGE,
          code: 'DATE_IN_PAST',
        });
      }
      if (msg.includes('ROOM_NOT_FOUND')) {
        return res.status(404).json({ error: 'Chambre introuvable' });
      }
      if (msg.includes('TOO_MANY_PENDING_PER_CLIENT_PER_ROOM')) {
        return res.status(409).json({ error: 'Vous avez déjà trop de demandes en attente pour cette chambre' });
      }
      if (msg.includes('TOO_MANY_PENDING_PER_ROOM')) {
        return res.status(409).json({ error: 'Trop de demandes en attente pour cette chambre, veuillez réessayer plus tard' });
      }
      if (clientKey && msg.includes('duplicate key') && msg.includes('client_key')) {
        const { data: winner } = await dbAdmin
          .from('reservations')
          .select(RESERVATION_COLUMNS)
          .eq('client_key', clientKey)
          .maybeSingle();
        if (winner) {
          if (!isOwnReservation(winner as { client_email?: unknown })) {
            return res.status(404).json({ error: 'Réservation introuvable' });
          }
          return res.status(200).json(await withBookingPayment(winner as { id: string }));
        }
      }
      throw rpcError;
    }
    const data = Array.isArray(rpcRows) ? rpcRows[0] : rpcRows;
    if (!data) throw new Error('Création de réservation échouée');

    const isReplay = Boolean(clientKey) && data.id !== reservationId;
    if (isReplay && !isOwnReservation(data as { client_email?: unknown })) {
      return res.status(404).json({ error: 'Réservation introuvable' });
    }

    if (!isReplay && totals.rate > 0) {
      const { error: promoError } = await dbAdmin
        .from('reservations')
        .update({
          promo_group: room.promo_group,
          remise_percent: totals.rate,
          montant_base: totals.base,
        })
        .eq('id', data.id);
      if (promoError) console.error('[reservations] promo update failed:', promoError.message);
    }

    if (!isReplay) {
      const { error: notifError } = await dbAdmin.from('notifications').insert({
        id: randomUUID(),
        type: 'reservation',
        room_title: room.title,
        room_id: room.id,
        client_name: parsedBody.data.client_name,
        client_email: parsedBody.data.client_email,
        client_phone: parsedBody.data.client_phone,
        message: `Nouvelle demande de réservation du ${parsedBody.data.date_debut} au ${parsedBody.data.date_fin}.`,
        reservation_id: data.id,
        gerant_id: room.gerant_id || null,
      });
      if (notifError) console.error('[reservations] insert notification échoué:', notifError.message);
      else void publishNotificationChanged('admin', 'gerant');
    }

    res.status(isReplay ? 200 : 201).json(await withBookingPayment(data as { id: string }));
  } catch (err) {
    next(err);
  }
};

router.post('/', requireClerkAuth, reserveLimiter, createReservation);
clientRouter.post('/', reserveLimiter, createReservation);

const updateReservationStatus = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = idParamsSchema.safeParse(req.params);
    const parsedBody = reservationStatusSchema.safeParse(req.body);
    if (!parsedParams.success || !parsedBody.success) {
      return res.status(400).json({ error: 'Données de réservation invalides' });
    }

    const authUserId = req.actor?.clerkUserId ?? req.auth?.userId;
    if (!authUserId) {
      return res.status(401).json({ error: 'Non autorisé' });
    }

    if (!(await isGerantUser(authUserId))) {
      return res.status(403).json({ error: 'Profil gérant introuvable' });
    }

    const { data: currentReservation, error: fetchError } = await dbAdmin
      .from('reservations')
      .select('id, room_id, room_title, client_email, date_debut, date_fin, statut, payment_status')
      .eq('id', parsedParams.data.id)
      .maybeSingle();
    if (fetchError) throw fetchError;
    if (!currentReservation) return res.status(404).json({ error: 'Réservation introuvable' });

    const { data: room } = await dbAdmin
      .from('rooms')
      .select('gerant_id')
      .eq('id', currentReservation.room_id)
      .maybeSingle();
    if (!room || room.gerant_id !== authUserId) {
      return res.status(403).json({ error: 'Non autorisé — cette réservation ne vous appartient pas' });
    }

    // Seul le CLIENT peut annuler une réservation engagée. Le gérant peut
    // confirmer une demande, ou la refuser tant qu'elle est en attente — mais
    // il ne peut pas annuler un séjour confirmé et payé : le client a réservé,
    // la chambre est retenue, et seule l'annulation du client (avec ses
    // frais de 3 %) libère le séjour.
    if (parsedBody.data.statut === 'annulee' && currentReservation.statut === 'confirmee') {
      return res.status(403).json({
        error: "Seul le client peut annuler une réservation confirmée.",
        code: 'RESERVATION_CANCELLATION_BY_GERANT_FORBIDDEN',
      });
    }

    // Rejeu de confirmation : renvoyer l'état courant sans RPC ni notification.
    const alreadyConfirmed =
      parsedBody.data.statut === 'confirmee' && currentReservation.statut === 'confirmee';

    let data: Record<string, unknown> | null = null;
    if (parsedBody.data.statut === 'confirmee' && !alreadyConfirmed) {
      const { data: rpcRows, error: rpcError } = await dbAdmin.rpc('confirm_reservation_checked', {
        p_reservation_id: parsedParams.data.id,
      });
      if (rpcError) {
        const msg = rpcError.message || '';
        if (msg.includes('DATE_CONFLICT')) {
          return res.status(409).json({ error: 'Conflit de dates avec une autre réservation confirmée' });
        }
        if (msg.includes('RESERVATION_NOT_PENDING')) {
          return res.status(409).json({
            error: 'Cette réservation a déjà été traitée',
            code: 'RESERVATION_NOT_PENDING',
          });
        }
        if (msg.includes('DATE_IN_PAST')) {
          return res.status(409).json({
            error: 'Impossible de confirmer une réservation dont la date de début est passée',
            code: 'DATE_IN_PAST',
          });
        }
        if (msg.includes('NOT_FOUND')) {
          return res.status(404).json({ error: 'Réservation introuvable' });
        }
        if (msg.includes('TOO_MANY_PENDING_PER_CLIENT_PER_ROOM')) {
          return res.status(409).json({ error: 'Vous avez déjà trop de demandes en attente pour cette chambre' });
        }
        if (msg.includes('TOO_MANY_PENDING_PER_ROOM')) {
          return res.status(409).json({ error: 'Trop de demandes en attente pour cette chambre, veuillez réessayer plus tard' });
        }
        throw rpcError;
      }
      data = (Array.isArray(rpcRows) ? rpcRows[0] : rpcRows) as Record<string, unknown> | null;
    } else if (alreadyConfirmed) {
      const { data: existing, error: existingError } = await dbAdmin
        .from('reservations')
        .select(RESERVATION_COLUMNS)
        .eq('id', parsedParams.data.id)
        .maybeSingle();
      if (existingError) throw existingError;
      data = existing as Record<string, unknown> | null;
    } else {
      const { data: updated, error } = await dbAdmin
        .from('reservations')
        .update({ statut: parsedBody.data.statut, responded_at: new Date().toISOString() })
        .eq('id', parsedParams.data.id)
        .select(RESERVATION_COLUMNS)
        .maybeSingle();
      if (error) throw error;
      data = updated;
    }
    if (!data) return res.status(404).json({ error: 'Réservation introuvable' });

    // Le client est informé de la décision du gérant (cloche + e-mail).
    // Fire-and-forget : une panne de notification ne change pas la réponse.
    if (
      !alreadyConfirmed &&
      (parsedBody.data.statut === 'confirmee' ||
        parsedBody.data.statut === 'annulee')
    ) {
      void notifyClientReservationDecision({
        clientEmail: currentReservation.client_email,
        confirmed: parsedBody.data.statut === 'confirmee',
        roomId: currentReservation.room_id,
        roomTitle: currentReservation.room_title,
      });
    }

    const refund =
      parsedBody.data.statut === 'annulee'
        ? await refundIfPaid(
            { id: parsedParams.data.id, payment_status: currentReservation.payment_status },
            currentReservation.statut === 'confirmee' ? 'gerant_cancellation' : 'gerant_refusal',
            `gerant:${authUserId}`,
          )
        : null;

    const { data: gerantData } = await dbAdmin
      .from('gerants')
      .select('phone, nom, prenom, is_verified, is_premium, premium_expires_at')
      .eq('clerk_user_id', room.gerant_id)
      .maybeSingle();

    res.json(hideClientPhone({ ...data, gerant_phone: gerantData?.phone || null, gerant_nom: gerantData?.nom || null, gerant_prenom: gerantData?.prenom || null, gerant_is_verified: gerantData?.is_verified || false, gerant_is_premium: isPremiumActive(gerantData), ...(refund ? { refund } : {}) }));
  } catch (err) {
    next(err);
  }
};

router.patch('/:id', requireClerkAuth, updateReservationStatus);
gerantRouter.patch('/:id', updateReservationStatus);

const gerantCancelReservation = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = idParamsSchema.safeParse(req.params);
    const parsedBody = reservationReasonSchema.safeParse(req.body);
    if (!parsedParams.success || !parsedBody.success) {
      return res.status(400).json({ error: 'Motif d’annulation invalide' });
    }

    const authUserId = req.actor?.clerkUserId ?? req.auth?.userId;
    if (!authUserId) return res.status(401).json({ error: 'Non autorisé' });
    if (!(await isGerantUser(authUserId))) {
      return res.status(403).json({ error: 'Profil gérant introuvable' });
    }

    const reservationId = parsedParams.data.id;
    const reason = parsedBody.data.reason;

    const { data: reservation, error: fetchError } = await dbAdmin
      .from('reservations')
      .select('id, room_id, room_title, client_email, client_name, date_debut, date_fin, statut, payment_status, annulee_reason')
      .eq('id', reservationId)
      .maybeSingle();
    if (fetchError) throw fetchError;
    if (!reservation) return res.status(404).json({ error: 'Réservation introuvable' });

    const { data: room } = await dbAdmin
      .from('rooms')
      .select('gerant_id')
      .eq('id', reservation.room_id)
      .maybeSingle();
    if (!room || room.gerant_id !== authUserId) {
      return res.status(403).json({ error: 'Non autorisé — cette réservation ne vous appartient pas' });
    }

    if (reservation.statut === 'annulee') {
      return res.json({
        ...(hideClientPhone(reservation as Record<string, unknown>) as Record<string, unknown>),
        success: true,
        idempotent: true,
        message: 'Réservation déjà annulée.',
        refund: reservation.payment_status && ['paid', 'partially_refunded'].includes(String(reservation.payment_status))
          ? { state: 'succeeded', reason: 'already_refunded', requested: false, status: 'succeeded', refundId: null }
          : { state: 'none', requested: false, status: null, refundId: null },
      });
    }
    if (reservation.statut !== 'confirmee') {
      return res.status(409).json({
        error: 'Seule une réservation confirmée peut être annulée par le gérant via cette action.',
        code: 'RESERVATION_NOT_CONFIRMED',
      });
    }

    const { data: updated, error: updateError } = await dbAdmin
      .from('reservations')
      .update({
        statut: 'annulee',
        responded_at: new Date().toISOString(),
        annulee_reason: 'gerant_cancellation',
      })
      .eq('id', reservationId)
      .eq('statut', 'confirmee')
      .select(RESERVATION_COLUMNS)
      .maybeSingle();
    if (updateError) throw updateError;
    if (!updated) {
      return res.status(409).json({
        error: 'Cette réservation a déjà été traitée',
        code: 'RESERVATION_NOT_PENDING',
      });
    }

    await insertReservationEvent({
      reservationId,
      eventType: 'gerant_cancellation',
      actor: `gerant:${authUserId}`,
      meta: {
        reason,
        previousStatus: reservation.statut,
        paymentStatus: reservation.payment_status ?? null,
        roomId: reservation.room_id,
        market: null,
      },
    });

    // Notification client : annulation gérant = remboursement total.
    void notifyClient({
      clientEmail: reservation.client_email,
      type: 'reservation_cancelled',
      roomId: reservation.room_id,
      roomTitle: reservation.room_title,
      message: `Votre réservation pour "${reservation.room_title ?? 'votre logement'}" a été annulée par l'hôte. Motif : ${reason}. Un remboursement intégral sera effectué si le séjour avait été payé.`,
      actionPath: '/ci/suivi-reservation',
    });

    const refund = await refundIfPaid(
      { id: reservationId, payment_status: reservation.payment_status },
      'gerant_cancellation',
      `gerant:${authUserId}`,
    );

    await dbAdmin.from('notifications').insert({
      id: randomUUID(),
      type: 'reservation_cancelled',
      room_title: reservation.room_title,
      room_id: reservation.room_id,
      client_name: reservation.client_name,
      client_email: reservation.client_email,
      client_phone: null,
      message: `Vous avez annulé la réservation confirmée de ${reservation.client_name} (${reservation.date_debut} → ${reservation.date_fin}). Motif : ${reason}`,
      reservation_id: reservationId,
      gerant_id: authUserId,
    });
    void publishNotificationChanged('admin', 'gerant');

    const { data: gerantData } = await dbAdmin
      .from('gerants')
      .select('phone, nom, prenom, is_verified, is_premium, premium_expires_at')
      .eq('clerk_user_id', room.gerant_id)
      .maybeSingle();

    return res.json(
      hideClientPhone({
        ...(updated as Record<string, unknown>),
        gerant_phone: gerantData?.phone || null,
        gerant_nom: gerantData?.nom || null,
        gerant_prenom: gerantData?.prenom || null,
        gerant_is_verified: gerantData?.is_verified || false,
        gerant_is_premium: isPremiumActive(gerantData),
        ...(refund ? { refund } : {}),
      }),
    );
  } catch (err) {
    next(err);
  }
};

gerantRouter.post('/:id/gerant-cancel', gerantCancelReservation);

const markReservationNoShow = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = idParamsSchema.safeParse(req.params);
    const parsedBody = reservationReasonSchema.safeParse(req.body);
    if (!parsedParams.success || !parsedBody.success) {
      return res.status(400).json({ error: 'Motif no-show invalide' });
    }

    const authUserId = req.actor?.clerkUserId ?? req.auth?.userId;
    if (!authUserId) return res.status(401).json({ error: 'Non autorisé' });
    if (!(await isGerantUser(authUserId))) {
      return res.status(403).json({ error: 'Profil gérant introuvable' });
    }

    const reservationId = parsedParams.data.id;
    const reason = parsedBody.data.reason;

    const { data: reservation, error: fetchError } = await dbAdmin
      .from('reservations')
      .select('id, room_id, room_title, client_email, client_name, date_debut, date_fin, statut, payment_status, annulee_reason')
      .eq('id', reservationId)
      .maybeSingle();
    if (fetchError) throw fetchError;
    if (!reservation) return res.status(404).json({ error: 'Réservation introuvable' });

    const { data: room } = await dbAdmin
      .from('rooms')
      .select('gerant_id')
      .eq('id', reservation.room_id)
      .maybeSingle();
    if (!room || room.gerant_id !== authUserId) {
      return res.status(403).json({ error: 'Non autorisé — cette réservation ne vous appartient pas' });
    }

    if (reservation.statut === 'annulee' && reservation.annulee_reason === 'no_show') {
      return res.json({
        ...(hideClientPhone(reservation as Record<string, unknown>) as Record<string, unknown>),
        success: true,
        idempotent: true,
        message: 'No-show déjà enregistré.',
      });
    }
    if (reservation.statut !== 'confirmee') {
      return res.status(409).json({
        error: 'Seule une réservation confirmée peut être signalée en no-show.',
        code: 'RESERVATION_NOT_CONFIRMED',
      });
    }
    if (!canMarkNoShow(reservation.date_debut)) {
      return res.status(409).json({
        error: NO_SHOW_TOO_EARLY_MESSAGE,
        code: 'NO_SHOW_TOO_EARLY',
        no_show_eligible_at: noShowEligibleAtIso(reservation.date_debut),
      });
    }

    // Payout maintenu (décision métier) : on ne rembourse PAS le client.
    // On clôture la réservation en annulée/no_show pour tracer l'incident.
    const { data: updated, error: updateError } = await dbAdmin
      .from('reservations')
      .update({
        statut: 'annulee',
        responded_at: new Date().toISOString(),
        annulee_reason: 'no_show',
      })
      .eq('id', reservationId)
      .eq('statut', 'confirmee')
      .select(RESERVATION_COLUMNS)
      .maybeSingle();
    if (updateError) throw updateError;
    if (!updated) {
      return res.status(409).json({
        error: 'Cette réservation a déjà été traitée',
        code: 'RESERVATION_NOT_PENDING',
      });
    }

    await insertReservationEvent({
      reservationId,
      eventType: 'no_show',
      actor: `gerant:${authUserId}`,
      meta: {
        reason,
        previousStatus: reservation.statut,
        paymentStatus: reservation.payment_status ?? null,
        roomId: reservation.room_id,
        payoutMaintained: true,
      },
    });

    void notifyClient({
      clientEmail: reservation.client_email,
      type: 'reservation_no_show',
      roomId: reservation.room_id,
      roomTitle: reservation.room_title,
      message: `Votre réservation pour "${reservation.room_title ?? 'votre logement'}" a été signalée comme non présentée (no-show) par l'hôte. Motif : ${reason}. Si vous contestez, contactez le support.`,
      actionPath: '/ci/suivi-reservation',
    });

    await dbAdmin.from('notifications').insert({
      id: randomUUID(),
      type: 'reservation_cancelled',
      room_title: reservation.room_title,
      room_id: reservation.room_id,
      client_name: reservation.client_name,
      client_email: reservation.client_email,
      client_phone: null,
      message: `No-show signalé pour ${reservation.client_name} (${reservation.date_debut} → ${reservation.date_fin}). Motif : ${reason}. Versement gérant maintenu.`,
      reservation_id: reservationId,
      gerant_id: authUserId,
    });
    void publishNotificationChanged('admin', 'gerant');

    return res.json(
      hideClientPhone({
        ...(updated as Record<string, unknown>),
        success: true,
        no_show: true,
        payout_maintained: true,
      }),
    );
  } catch (err) {
    next(err);
  }
};

gerantRouter.post('/:id/no-show', markReservationNoShow);

const cancelReservation = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = idParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return res.status(400).json({ error: 'Identifiant invalide' });
    }

    const authUserId = req.actor?.clerkUserId ?? req.auth?.userId;
    if (!authUserId) return res.status(401).json({ error: 'Non autorisé' });

    const { data: client } = await dbAdmin
      .from('clients')
      .select('email')
      .eq('clerk_user_id', authUserId)
      .maybeSingle();
    if (!client) return res.status(404).json({ error: 'Profil client introuvable' });

    const { data: reservation, error: fetchError } = await dbAdmin
      .from('reservations')
      .select('id, client_name, client_email, client_phone, room_id, room_title, date_debut, date_fin, statut, payment_status')
      .eq('id', parsedParams.data.id)
      .maybeSingle();
    if (fetchError) throw fetchError;
    if (!reservation) return res.status(404).json({ error: 'Réservation introuvable' });

    if (reservation.client_email.toLowerCase() !== client.email.toLowerCase()) {
      return res.status(403).json({ error: 'Cette réservation ne vous appartient pas' });
    }
    if (reservation.statut === 'annulee') {
      return res.status(400).json({ error: 'Cette réservation est déjà annulée' });
    }
    // P1.7 : une demande en attente n'engage pas encore le séjour -> annulation
    // libre, sans fenêtre 24 h et sans frais. Une confirmée reste soumise à la
    // fenêtre de 24 h (frais d'annulation gérés côté remboursement).
    if (reservation.statut === 'confirmee' && !canCancelReservation(reservation.date_debut)) {
      return res.status(403).json({
        error: CANCELLATION_TOO_LATE_MESSAGE,
        code: 'CANCELLATION_DEADLINE_PASSED',
        cancellation_deadline: cancellationDeadlineIso(reservation.date_debut),
      });
    }

    const { data, error } = await dbAdmin
      .from('reservations')
      .update({
        statut: 'annulee',
        responded_at: new Date().toISOString(),
        annulee_reason: reservation.statut === 'en_attente' ? 'client_cancelled_pending' : 'client_cancellation',
      })
      .eq('id', parsedParams.data.id)
      .select('id, room_id, room_title, date_debut, date_fin, statut, created_at')
      .single();
    if (error) throw error;

    const { data: room } = await dbAdmin
      .from('rooms')
      .select('gerant_id')
      .eq('id', data.room_id)
      .maybeSingle();

    await dbAdmin.from('notifications').insert({
      id: randomUUID(),
      type: 'reservation_cancelled',
      room_title: data.room_title,
      room_id: data.room_id,
      client_name: reservation.client_name,
      client_email: reservation.client_email,
      client_phone: reservation.client_phone,
      message: `Le client ${reservation.client_name} a annulé sa réservation du ${reservation.date_debut} au ${reservation.date_fin}`,
      reservation_id: data.id,
      gerant_id: room?.gerant_id || null,
    });
    void publishNotificationChanged('admin', 'gerant');

    const refund = await refundIfPaid(
      { id: parsedParams.data.id, payment_status: reservation.payment_status },
      'client_cancellation',
      `client:${authUserId}`,
    );

    res.json(refund ? { ...data, refund } : data);
  } catch (err) {
    next(err);
  }
};

router.post('/:id/cancel', requireClerkAuth, cancelReservation);
clientRouter.post('/:id/cancel', cancelReservation);

const startReservationPayment = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = idParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return res.status(400).json({ error: 'Identifiant invalide' });
    }

    const authUserId = req.actor?.clerkUserId ?? req.auth?.userId;
    if (!authUserId) return res.status(401).json({ error: 'Non autorisé' });

    // On n'ouvre un checkout que pour une réservation appartenant au client
    // connecté. Sans ce contrôle, n'importe qui connaissant un UUID pouvait
    // générer des sessions pawaPay et passer la réservation en `pending`.
    const [clientEmail, { data: reservation, error: fetchError }] = await Promise.all([
      resolveClientEmail(authUserId),
      dbAdmin
        .from('reservations')
        .select('client_email')
        .eq('id', parsedParams.data.id)
        .maybeSingle(),
    ]);
    if (fetchError) throw fetchError;
    if (!clientEmail) return res.status(403).json({ error: 'Profil client introuvable' });
    if (!reservation) {
      return res.status(404).json({ error: 'Réservation introuvable', code: 'PAYMENT_NOT_FOUND' });
    }
    if (String(reservation.client_email ?? '').toLowerCase() !== clientEmail.toLowerCase()) {
      return res.status(403).json({ error: 'Cette réservation ne vous appartient pas' });
    }

    const start = await startBookingPayment(parsedParams.data.id);
    if (start.state === 'unavailable') {
      return res.status(422).json({
        error: "Le paiement en ligne n'est pas disponible pour cette réservation.",
        code: 'ONLINE_PAYMENT_DISABLED',
      });
    }
    if (start.state === 'paid') {
      return res.json({ state: 'paid', reference: start.reference });
    }

    return res.json({
      state: 'checkout',
      reference: start.session.reference,
      checkout_url: start.session.checkoutUrl,
      redirectUrl: start.session.redirectUrl,
      checkoutId: start.session.checkoutId,
      amount: start.session.amount,
      currency: start.session.currency,
      amount_xof: start.session.amountXof,
      expires_at: start.session.expiresAt,
    });
  } catch (err) {
    if (sendPaymentError(res, err)) return;
    next(err);
  }
};

router.post('/:id/payment', requireClerkAuth, paymentLimiter, startReservationPayment);
clientRouter.post('/:id/payment', paymentLimiter, startReservationPayment);

const confirmReservationPaymentHandler = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedBody = reservationPaymentConfirmSchema.safeParse(req.body);
    if (!parsedBody.success) {
      return res.status(400).json({ error: 'Référence de paiement invalide' });
    }

    const confirmation = await confirmBookingPayment(
      parsedBody.data.reference,
      parsedBody.data.confirm_token,
    );
    return res.json({
      success: true,
      already_paid: confirmation.alreadyPaid,
      payment_status: confirmation.paymentStatus,
      paid_at: confirmation.paidAt,
      reservation: confirmation.reservation,
    });
  } catch (err) {
    if (sendPaymentError(res, err)) return;
    next(err);
  }
};
router.post('/payment/confirm', paymentLimiter, confirmReservationPaymentHandler);
clientRouter.post('/payment/confirm', paymentLimiter, confirmReservationPaymentHandler);

/**
 * Compteur des demandes en attente pour le gérant connecté. Évite que la
 * barre latérale appelle `/api/reservations` (réservé aux clients) et
 * génère un 403 à chaque navigation dans l'espace gérant.
 */
const getGerantPendingCount = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const authUserId = req.actor?.clerkUserId ?? req.auth?.userId;
    if (!authUserId) return res.status(401).json({ error: 'Non autorisé' });
    if (!(await isGerantUser(authUserId))) {
      return res.json({ count: 0 });
    }

    const { data: rooms } = await dbAdmin
      .from('rooms')
      .select('id')
      .eq('gerant_id', authUserId);
    const ids = (Array.isArray(rooms) ? rooms : [])
      .map((row) => row.id)
      .filter((id): id is string => typeof id === 'string' && id.length > 0);
    if (ids.length === 0) return res.json({ count: 0 });

    const pending = await fetchAllRows<{ id: string }>((from, to) =>
      dbAdmin
        .from('reservations')
        .select('id')
        .eq('statut', 'en_attente')
        .in('room_id', ids)
        .range(from, to),
    );
    return res.json({ count: pending.length });
  } catch (err) {
    next(err);
  }
};

router.get('/gerant-pending', requireClerkAuth, getGerantPendingCount);
gerantRouter.get('/pending', getGerantPendingCount);

const checkAvailability = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedQuery = reservationCheckQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      const dateInPast = parsedQuery.error.issues.some(
        (issue) =>
          issue.path[0] === 'date_debut' && issue.message === RESERVATION_DATE_IN_PAST_MESSAGE,
      );
      if (dateInPast) {
        return res.status(400).json({
          error: RESERVATION_DATE_IN_PAST_MESSAGE,
          code: 'DATE_IN_PAST',
        });
      }
      return res.status(400).json({ error: 'Paramètres de disponibilité invalides' });
    }

    await expireStalePending(parsedQuery.data.room_id);

    const { data: conflict, error: rpcError } = await dbAdmin.rpc('has_date_conflict', {
      p_room_id: parsedQuery.data.room_id,
      p_date_debut: parsedQuery.data.date_debut,
      p_date_fin: parsedQuery.data.date_fin,
      p_exclude_id: parsedQuery.data.exclude_id ?? null,
    });
    if (!rpcError) {
      return res.json({ hasConflict: Boolean(conflict) });
    }

    const missingFunction =
      (rpcError as { code?: string }).code === 'PGRST202' ||
      (rpcError.message || '').includes('Could not find the function');
    if (!missingFunction) throw rpcError;
    console.warn(
      "[reservations] RPC has_date_conflict introuvable : exécuter backend/migrations/integrity_migration.sql (repli tronqué à 1000 lignes)",
    );

    let query = dbAdmin
      .from('reservations')
      .select('id, room_id, date_debut, date_fin, statut')
      .eq('room_id', parsedQuery.data.room_id)
      .neq('statut', 'annulee')
      .limit(1000);
    if (parsedQuery.data.exclude_id) {
      query = query.neq('id', parsedQuery.data.exclude_id);
    }

    const { data: reservations, error } = await query;
    if (error) throw error;
    if ((reservations || []).length === 1000) {
      console.warn('[reservations] /check : 1000 lignes atteintes, résultat potentiellement incomplet');
    }

    const newStart = new Date(parsedQuery.data.date_debut).getTime();
    const newEnd = new Date(parsedQuery.data.date_fin).getTime();
    const hasConflict = (reservations || []).some((reservation) => {
      if (!reservation.date_debut || !reservation.date_fin) return false;
      const existingStart = new Date(reservation.date_debut).getTime();
      const existingEnd = new Date(reservation.date_fin).getTime();
      return newStart < existingEnd && newEnd > existingStart;
    });

    res.json({ hasConflict });
  } catch (err) {
    next(err);
  }
};

router.get('/check', checkAvailability);
publicRouter.get('/check', checkAvailability);

const getReservation = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = idParamsSchema.safeParse(req.params);
    if (!parsed.success) {
      return res.status(400).json({ error: 'ID de réservation invalide' });
    }

    // Sélection explicite des colonnes pour éviter tout problème
    const { data, error } = await dbAdmin
      .from('reservations')
      .select('id, client_name, client_email, client_phone, room_id, room_title, date_debut, date_fin, montant, duree_nombre, duree_unite, statut, created_at, responded_at, payment_status, paid_at, refunded_amount')
      .eq('id', parsed.data.id)
      .maybeSingle();

    if (error) {
      console.error('Erreur lors de la récupération de la réservation:', error);
      throw error;
    }
    if (!data) {
      return res.status(404).json({ error: 'Réservation introuvable' });
    }

    // Admin : accès complet. Surface client : uniquement sa propre réservation
    // (un id tiers est indiscernable d'une réservation absente).
    const isAdmin = Boolean(req.admin);
    if (!isAdmin && req.actor?.type === 'client') {
      const authUserId = req.actor.clerkUserId ?? req.auth?.userId;
      if (!authUserId) return res.status(401).json({ error: 'Non autorisé' });
      const clientEmail = await resolveClientEmail(authUserId);
      if (!clientEmail) return res.status(403).json({ error: 'Profil client introuvable' });
      const ownerEmail = String((data as { client_email?: unknown }).client_email ?? '');
      if (ownerEmail.toLowerCase() !== clientEmail.toLowerCase()) {
        return res.status(404).json({ error: 'Réservation introuvable' });
      }
      return res.json(data);
    }

    // Alias legacy (Clerk ou admin) : on conserve le comportement historique
    // (numéro masqué pour les non-admins), la migration gérant arrivant en phase 4.
    res.json(isAdmin ? data : hideClientPhone(data as Record<string, unknown>));
  } catch (err) {
    console.error('Erreur dans la route /:id:', err);
    next(err);
  }
};

router.get('/:id', requireClerkOrAdminAuth, getReservation);
clientRouter.get('/:id', getReservation);

export default router;