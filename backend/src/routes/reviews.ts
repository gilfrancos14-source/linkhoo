import { Router, Request, Response, NextFunction } from 'express';
import { dbAdmin } from '../config/db';
import { requireClerkAuth } from '../middleware/clerkAuth';
import { createClientLimiter } from '../utils/rateLimiters';
import {
  REVIEW_SCORE_KEYS,
  reviewCreateSchema,
  reviewRoomQuerySchema,
} from '../validations/review';
import { attachTranslations, enqueueTranslations, resolveLocale } from '../i18n/translations';
import {
  fetchRoomReviewStats,
  type RoomReviewStats,
} from '../services/reviewStats';

const router = Router();
/** Surface publique : lectures uniquement. */
export const publicRouter = Router();
/** Surface client (`/api/client/reviews`) : acteur déjà résolu par la surface. */
export const clientRouter = Router();
const reviewsLimiter = createClientLimiter({ prefix: 'reviews' });
const REVIEW_SCORE_COLUMNS = `, ${REVIEW_SCORE_KEYS.join(', ')}`;

// GET /api/reviews?room_id= — avis publics d'un appartement + agrégats
const listRoomReviews = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedQuery = reviewRoomQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      return res.status(400).json({ error: 'Paramètre room_id invalide' });
    }
    const roomId = parsedQuery.data.room_id;

    const { data: room, error: roomError } = await dbAdmin
      .from('rooms')
      .select('id, gerant_id')
      .eq('id', roomId)
      .maybeSingle();
    if (roomError) throw roomError;
    if (!room) return res.status(404).json({ error: 'Chambre introuvable' });

    const { data: roomReviews, error } = await dbAdmin
      .from('reviews')
      .select(`id, room_id, gerant_id, client_name, note_appartement, note_gerant, commentaire, created_at${REVIEW_SCORE_COLUMNS}`)
      .eq('room_id', roomId)
      .order('created_at', { ascending: false });
    if (error) throw error;

    const reviews = await attachTranslations(
      roomReviews || [],
      'review',
      resolveLocale(req.query.lang),
    );
    // Moyenne + histogramme des notes : logique backend (une seule source de
    // vérité, partagée avec les cartes de la landing via `fetchRoomReviewStats`).
    const stats = await fetchRoomReviewStats([roomId]).catch(
      () => new Map<string, RoomReviewStats>(),
    );
    const roomStats = stats.get(roomId) ?? null;
    const roomAvg = roomStats?.rating ?? null;
    const roomCount = roomStats?.count ?? reviews.length;

    let gerantAvg: number | null = null;
    let gerantCount = 0;
    if (room.gerant_id) {
      const { data: gerantReviews } = await dbAdmin
        .from('reviews')
        .select('note_gerant')
        .eq('gerant_id', room.gerant_id);
      const list = gerantReviews || [];
      gerantCount = list.length;
      gerantAvg = list.length
        ? list.reduce((sum, r) => sum + r.note_gerant, 0) / list.length
        : null;
    }

    // Moyennes des six critères : uniquement sur les avis qui les ont renseignés.
    const scores: Record<string, number | null> = {};
    for (const key of REVIEW_SCORE_KEYS) {
      const values = (roomReviews ?? [])
        .map((review) => Number((review as Record<string, unknown>)[key]))
        .filter((value) => Number.isFinite(value) && value >= 1 && value <= 5);
      scores[key] = values.length
        ? Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10
        : null;
    }

    res.json({
      reviews,
      room_avg: roomAvg,
      room_count: roomCount,
      room_distribution: roomStats?.distribution ?? [],
      gerant_avg: gerantAvg,
      gerant_count: gerantCount,
      scores,
    });
  } catch (err) {
    next(err);
  }
};

router.get('/', reviewsLimiter, listRoomReviews);
publicRouter.get('/', reviewsLimiter, listRoomReviews);

// GET /api/reviews/mine — avis du client connecté
const listMyReviews = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const authUserId = req.actor?.clerkUserId ?? req.auth?.userId;
    if (!authUserId) return res.status(401).json({ error: 'Non autorisé' });

    const { data: client } = await dbAdmin
      .from('clients')
      .select('id')
      .eq('clerk_user_id', authUserId)
      .maybeSingle();
    if (!client) return res.json([]);

    const { data, error } = await dbAdmin
      .from('reviews')
      .select('id, room_id, gerant_id, client_name, reservation_id, note_appartement, note_gerant, commentaire, created_at')
      .eq('client_id', client.id)
      .order('created_at', { ascending: false });
    if (error) throw error;
    res.json(data || []);
  } catch (err) {
    next(err);
  }
};

router.get('/mine', requireClerkAuth, listMyReviews);
clientRouter.get('/mine', listMyReviews);

// GET /api/reviews/featured — derniers avis publics commentés (accueil)
const listFeaturedReviews = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { data, error } = await dbAdmin
      .from('reviews')
      .select(
        'id, room_id, client_name, note_appartement, commentaire, created_at, room:rooms(title, ville, market)',
      )
      .not('commentaire', 'is', null)
      .neq('commentaire', '')
      .order('created_at', { ascending: false })
      .limit(6);
    if (error) throw error;

    const rows = await attachTranslations(
      Array.isArray(data) ? data : [],
      'review',
      resolveLocale(req.query.lang),
    );
    const roomIds = rows
      .map((row) => row.room_id)
      .filter((id): id is string => typeof id === 'string' && id.length > 0);

    // La note affichée sur une carte est la moyenne de l'appartement, pas la
    // note individuelle de l'avis cité. Repli côté client si absente.
    const stats = await fetchRoomReviewStats(roomIds).catch(
      () => new Map<string, RoomReviewStats>(),
    );

    res.json(
      rows.map((row) => ({
        ...row,
        room_avg: row.room_id ? (stats.get(row.room_id)?.rating ?? null) : null,
      })),
    );
  } catch (err) {
    next(err);
  }
};

router.get('/featured', reviewsLimiter, listFeaturedReviews);
publicRouter.get('/featured', reviewsLimiter, listFeaturedReviews);

// POST /api/reviews — publier un avis (réservation confirmée, une seule fois)
const createReview = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedBody = reviewCreateSchema.safeParse(req.body);
    if (!parsedBody.success) {
      return res.status(400).json({ error: 'Données d\'avis invalides', details: parsedBody.error.flatten() });
    }

    const authUserId = req.actor?.clerkUserId ?? req.auth?.userId;
    if (!authUserId) return res.status(401).json({ error: 'Non autorisé' });

    const { data: client } = await dbAdmin
      .from('clients')
      .select('id, email, nom, prenom')
      .eq('clerk_user_id', authUserId)
      .maybeSingle();
    if (!client) {
      return res.status(404).json({ error: 'Profil client introuvable' });
    }

    const { data: reservation, error: resError } = await dbAdmin
      .from('reservations')
      .select('id, client_email, room_id, room_title, statut')
      .eq('id', parsedBody.data.reservation_id)
      .maybeSingle();
    if (resError) throw resError;
    if (!reservation) return res.status(404).json({ error: 'Réservation introuvable' });

    if (reservation.client_email.toLowerCase() !== client.email.toLowerCase()) {
      return res.status(403).json({ error: 'Cette réservation ne vous appartient pas' });
    }
    if (reservation.statut !== 'confirmee') {
      return res.status(400).json({ error: 'Seules les réservations confirmées peuvent être notées' });
    }

    const { data: existingReview } = await dbAdmin
      .from('reviews')
      .select('id')
      .eq('reservation_id', reservation.id)
      .maybeSingle();
    if (existingReview) {
      return res.status(409).json({ error: 'Vous avez déjà laissé un avis pour cette réservation' });
    }

    const { data: room } = await dbAdmin
      .from('rooms')
      .select('gerant_id')
      .eq('id', reservation.room_id)
      .maybeSingle();

    const clientName = [client.prenom, client.nom].filter(Boolean).join(' ')
      || reservation.client_email.split('@')[0];

    const scoreValues = Object.fromEntries(
      REVIEW_SCORE_KEYS.map((key) => [key, parsedBody.data[key] ?? null]),
    );

    const { data, error } = await dbAdmin
      .from('reviews')
      .insert({
        room_id: reservation.room_id,
        gerant_id: room?.gerant_id || null,
        client_id: client.id,
        client_name: clientName,
        reservation_id: reservation.id,
        note_appartement: parsedBody.data.note_appartement,
        note_gerant: parsedBody.data.note_gerant,
        commentaire: parsedBody.data.commentaire || '',
        ...scoreValues,
      })
      .select(`id, room_id, gerant_id, client_name, reservation_id, note_appartement, note_gerant, commentaire, created_at${REVIEW_SCORE_COLUMNS}`)
      .single();
    if (error) throw error;

    if (data?.id) {
      void enqueueTranslations('review', data.id, data as Record<string, unknown>);
    }

    res.status(201).json(data);
  } catch (err) {
    next(err);
  }
};

router.post('/', requireClerkAuth, createReview);
clientRouter.post('/', createReview);

export default router;
