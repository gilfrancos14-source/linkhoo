import { Router, Request, Response, NextFunction } from 'express';
import { randomUUID } from 'crypto';
import { dbAdmin, dbPublic } from '../config/db';
import { requireAdminAuth } from '../middleware/requireAdminAuth';
import { requirePermission, requireSuperadmin } from '../middleware/adminPermissions';
import { idParamsSchema } from '../validations/common';
import { destinationQuerySchema, destinationCreateSchema, destinationUpdateSchema } from '../validations/tourism';
import { partitionDestinations, upcomingEventCities, upcomingWindow, type DestinationRecord } from '../utils/tourism';
import { TOURISM_COLUMNS } from '../utils/selects';
import { attachTranslations, enqueueTranslations, resolveLocale } from '../i18n/translations';

const router = Router();
export const publicRouter = Router();
export const adminRouter = Router();

const listDestinations = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedQuery = destinationQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) return res.status(400).json({ error: 'Param�tres invalides' });
    const market = parsedQuery.data.market;
    const today = new Date().toISOString().slice(0, 10);
    const { to } = upcomingWindow(today);
    const [eventsResult, destinationsResult] = await Promise.all([
      dbPublic.from('events').select('city, event_date').eq('market', market).gte('event_date', today).lte('event_date', to),
      dbPublic.from('tourism_destinations').select(TOURISM_COLUMNS).eq('market', market),
    ]);
    if (eventsResult.error) throw eventsResult.error;
    if (destinationsResult.error) throw destinationsResult.error;
    const upcoming = upcomingEventCities((eventsResult.data ?? []) as unknown as { city: string; event_date: string }[], today);
    const { big, small } = partitionDestinations((destinationsResult.data ?? []) as unknown as DestinationRecord[], upcoming);
    const locale = resolveLocale(req.query.lang);
    const [translatedBig, translatedSmall] = await Promise.all([
      attachTranslations(big, 'destination', locale),
      attachTranslations(small, 'destination', locale),
    ]);
    res.json({ big: translatedBig, small: translatedSmall });
  } catch (err) { next(err); }
};

const createDestination = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedBody = destinationCreateSchema.safeParse(req.body);
    if (!parsedBody.success) return res.status(400).json({ error: 'Donn�es de destination invalides' });
    const { data, error } = await dbAdmin.from('tourism_destinations').insert({ id: randomUUID(), ...parsedBody.data }).select(TOURISM_COLUMNS).single();
    if (error) throw error;
    if (data?.id) void enqueueTranslations('destination', data.id, data as Record<string, unknown>);
    res.status(201).json(data);
  } catch (err) { next(err); }
};

const updateDestination = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = idParamsSchema.safeParse(req.params);
    const parsedBody = destinationUpdateSchema.safeParse(req.body);
    if (!parsedParams.success || !parsedBody.success || Object.keys(parsedBody.data).length === 0) {
      return res.status(400).json({ error: 'Donn�es de destination invalides' });
    }
    const { data, error } = await dbAdmin.from('tourism_destinations').update(parsedBody.data).eq('id', parsedParams.data.id).select(TOURISM_COLUMNS).maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Destination introuvable' });
    void enqueueTranslations('destination', data.id, data as Record<string, unknown>);
    res.json(data);
  } catch (err) { next(err); }
};

const deleteDestination = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = idParamsSchema.safeParse(req.params);
    if (!parsedParams.success) return res.status(400).json({ error: 'Identifiant invalide' });
    const { data, error } = await dbAdmin.from('tourism_destinations').delete().eq('id', parsedParams.data.id).select('id').maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Destination introuvable' });
    res.status(204).send();
  } catch (err) { next(err); }
};

router.get('/', listDestinations);
publicRouter.get('/', listDestinations);
router.post('/', requireAdminAuth, requirePermission('destinations'), createDestination);
router.put('/:id', requireAdminAuth, requirePermission('destinations'), updateDestination);
router.delete('/:id', requireAdminAuth, requireSuperadmin, deleteDestination);

adminRouter.post('/', requireAdminAuth, requirePermission('destinations'), createDestination);
adminRouter.put('/:id', requireAdminAuth, requirePermission('destinations'), updateDestination);
adminRouter.delete('/:id', requireAdminAuth, requireSuperadmin, deleteDestination);

export default router;
