import { Router, Request, Response, NextFunction } from 'express';
import { randomUUID } from 'crypto';
import { dbAdmin, dbPublic } from '../config/db';
import { requireAdminAuth } from '../middleware/requireAdminAuth';
import { requirePermission, requireSuperadmin } from '../middleware/adminPermissions';
import { idParamsSchema } from '../validations/common';
import { eventQuerySchema, eventCreateSchema, eventUpdateSchema } from '../validations/event';
import { EVENT_COLUMNS } from '../utils/selects';
import { attachTranslations, enqueueTranslations, resolveLocale } from '../i18n/translations';

const router = Router();
export const publicRouter = Router();
export const adminRouter = Router();

const PAST_MARGIN_DAYS = 7;
function pastCutoff(): string {
  return new Date(Date.now() - PAST_MARGIN_DAYS * 86400000).toISOString().slice(0, 10);
}

function requireAdminForPast(req: Request, res: Response, next: NextFunction) {
  if (req.query.include_past === '1') {
    requireAdminAuth(req, res, (err?: unknown) => {
      if (err) return next(err);
      requirePermission('evenements')(req, res, next);
    });
    return;
  }
  next();
}

const listEvents = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedQuery = eventQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) return res.status(400).json({ error: 'Param�tres invalides' });
    let query = dbPublic.from('events').select(EVENT_COLUMNS);
    if (parsedQuery.data.market) query = query.eq('market', parsedQuery.data.market);
    if (parsedQuery.data.include_past !== '1') query = query.gte('event_date', pastCutoff());
    const { data, error } = await query.order('event_date', { ascending: true }).order('id', { ascending: true });
    if (error) throw error;
    res.json(await attachTranslations(data ?? [], 'event', resolveLocale(req.query.lang)));
  } catch (err) { next(err); }
};

const createEvent = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedBody = eventCreateSchema.safeParse(req.body);
    if (!parsedBody.success) return res.status(400).json({ error: "Donn�es d'�v�nement invalides" });
    const { data, error } = await dbAdmin.from('events').insert({ ...parsedBody.data, id: randomUUID() }).select(EVENT_COLUMNS).single();
    if (error) throw error;
    if (data?.id) void enqueueTranslations('event', data.id, data as Record<string, unknown>);
    res.status(201).json(data);
  } catch (err) { next(err); }
};

const updateEvent = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = idParamsSchema.safeParse(req.params);
    const parsedBody = eventUpdateSchema.safeParse(req.body);
    if (!parsedParams.success || !parsedBody.success || Object.keys(parsedBody.data).length === 0) {
      return res.status(400).json({ error: "Donn�es d'�v�nement invalides" });
    }
    const { id: _ignoredId, ...patch } = parsedBody.data as Record<string, unknown>;
    if (Object.keys(patch).length === 0) return res.status(400).json({ error: "Donn�es d'�v�nement invalides" });
    const { data, error } = await dbAdmin.from('events').update(patch).eq('id', parsedParams.data.id).select(EVENT_COLUMNS).maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: '�v�nement introuvable' });
    void enqueueTranslations('event', data.id, data as Record<string, unknown>);
    res.json(data);
  } catch (err) { next(err); }
};

const deleteEvent = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = idParamsSchema.safeParse(req.params);
    if (!parsedParams.success) return res.status(400).json({ error: 'Identifiant invalide' });
    const { data, error } = await dbAdmin.from('events').delete().eq('id', parsedParams.data.id).select('id').maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: '�v�nement introuvable' });
    res.status(204).send();
  } catch (err) { next(err); }
};

router.get('/', requireAdminForPast, listEvents);
publicRouter.get('/', requireAdminForPast, listEvents);
router.post('/', requireAdminAuth, requirePermission('evenements'), createEvent);
router.put('/:id', requireAdminAuth, requirePermission('evenements'), updateEvent);
router.delete('/:id', requireAdminAuth, requireSuperadmin, deleteEvent);

adminRouter.post('/', requireAdminAuth, requirePermission('evenements'), createEvent);
adminRouter.put('/:id', requireAdminAuth, requirePermission('evenements'), updateEvent);
adminRouter.delete('/:id', requireAdminAuth, requireSuperadmin, deleteEvent);

export default router;
