import { Router, Request, Response, NextFunction } from 'express';
import { randomUUID } from 'crypto';
import { dbAdmin, dbPublic } from '../config/db';
import { requireAdminAuth } from '../middleware/requireAdminAuth';
import { requirePermission, requireSuperadmin } from '../middleware/adminPermissions';
import { idParamsSchema, marketQuerySchema } from '../validations/common';
import { bannerCreateSchema, bannerUpdateSchema } from '../validations/banner';
import { BANNER_COLUMNS } from '../utils/selects';
import { attachTranslations, enqueueTranslations, resolveLocale } from '../i18n/translations';

const router = Router();
export const publicRouter = Router();
export const adminRouter = Router();
const validSections = ['popular', 'promos', 'categories', 'events', 'hero'] as const;

const listBanners = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedQuery = marketQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) return res.status(400).json({ error: 'Param�tres invalides' });
    let query = dbPublic.from('banners').select(BANNER_COLUMNS).order('order', { ascending: true });
    if (parsedQuery.data.market) query = query.eq('market', parsedQuery.data.market);
    const section = req.query.section;
    if (section !== undefined && (typeof section !== 'string' || !validSections.includes(section as typeof validSections[number]))) {
      return res.status(400).json({ error: 'Section invalide' });
    }
    if (typeof section === 'string') query = query.eq('section', section);
    const { data, error } = await query;
    if (error) throw error;
    res.json(await attachTranslations(data ?? [], 'banner', resolveLocale(req.query.lang)));
  } catch (err) { next(err); }
};

const createBanner = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedBody = bannerCreateSchema.safeParse(req.body);
    if (!parsedBody.success) return res.status(400).json({ error: 'Donn�es de banni�re invalides' });
    const { data, error } = await dbAdmin.from('banners').insert({ id: randomUUID(), ...parsedBody.data }).select(BANNER_COLUMNS).single();
    if (error) throw error;
    if (data?.id) void enqueueTranslations('banner', data.id, data as Record<string, unknown>);
    res.status(201).json(data);
  } catch (err) { next(err); }
};

const updateBanner = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = idParamsSchema.safeParse(req.params);
    const parsedBody = bannerUpdateSchema.safeParse(req.body);
    if (!parsedParams.success || !parsedBody.success || Object.keys(parsedBody.data).length === 0) {
      return res.status(400).json({ error: 'Donn�es de banni�re invalides' });
    }
    const { data, error } = await dbAdmin.from('banners').update(parsedBody.data).eq('id', parsedParams.data.id).select(BANNER_COLUMNS).maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Banni�re introuvable' });
    void enqueueTranslations('banner', data.id, data as Record<string, unknown>);
    res.json(data);
  } catch (err) { next(err); }
};

const deleteBanner = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = idParamsSchema.safeParse(req.params);
    if (!parsedParams.success) return res.status(400).json({ error: 'Identifiant invalide' });
    const { data, error } = await dbAdmin.from('banners').delete().eq('id', parsedParams.data.id).select('id').maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Banni�re introuvable' });
    res.status(204).send();
  } catch (err) { next(err); }
};

router.get('/', listBanners);
publicRouter.get('/', listBanners);
router.post('/', requireAdminAuth, requirePermission('bannieres'), createBanner);
router.put('/:id', requireAdminAuth, requirePermission('bannieres'), updateBanner);
router.delete('/:id', requireAdminAuth, requireSuperadmin, deleteBanner);

adminRouter.post('/', requireAdminAuth, requirePermission('bannieres'), createBanner);
adminRouter.put('/:id', requireAdminAuth, requirePermission('bannieres'), updateBanner);
adminRouter.delete('/:id', requireAdminAuth, requireSuperadmin, deleteBanner);

export default router;
