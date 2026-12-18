import { Router, Request, Response, NextFunction } from 'express';
import { randomUUID } from 'crypto';
import { dbAdmin, dbPublic } from '../config/db';
import { requireAdminAuth } from '../middleware/requireAdminAuth';
import { requirePermission, requireSuperadmin } from '../middleware/adminPermissions';
import { idParamsSchema } from '../validations/common';
import { escapadeQuerySchema, escapadeCreateSchema, escapadeUpdateSchema } from '../validations/escapade';
import { ESCAPADE_COLUMNS } from '../utils/selects';
import { attachTranslations, enqueueTranslations, resolveLocale } from '../i18n/translations';

const router = Router();
export const publicRouter = Router();
export const adminRouter = Router();

const listEscapades = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedQuery = escapadeQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) return res.status(400).json({ error: 'Param�tres invalides' });
    const market = parsedQuery.data.market;
    const { data, error } = await dbPublic.from('escapades').select(ESCAPADE_COLUMNS).eq('market', market).order('created_at', { ascending: true }).order('id', { ascending: true });
    if (error) throw error;
    res.json(await attachTranslations(data ?? [], 'escapade', resolveLocale(req.query.lang)));
  } catch (err) { next(err); }
};

const createEscapade = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedBody = escapadeCreateSchema.safeParse(req.body);
    if (!parsedBody.success) return res.status(400).json({ error: "Donn�es d'escapade invalides" });
    const { data, error } = await dbAdmin.from('escapades').insert({ ...parsedBody.data, id: randomUUID() }).select(ESCAPADE_COLUMNS).single();
    if (error) throw error;
    if (data?.id) void enqueueTranslations('escapade', data.id, data as Record<string, unknown>);
    res.status(201).json(data);
  } catch (err) { next(err); }
};

const updateEscapade = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = idParamsSchema.safeParse(req.params);
    const parsedBody = escapadeUpdateSchema.safeParse(req.body);
    if (!parsedParams.success || !parsedBody.success || Object.keys(parsedBody.data).length === 0) {
      return res.status(400).json({ error: "Donn�es d'escapade invalides" });
    }
    const { id: _ignoredId, ...patch } = parsedBody.data as Record<string, unknown>;
    if (Object.keys(patch).length === 0) return res.status(400).json({ error: "Donn�es d'escapade invalides" });
    const { data, error } = await dbAdmin.from('escapades').update(patch).eq('id', parsedParams.data.id).select(ESCAPADE_COLUMNS).maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Escapade introuvable' });
    void enqueueTranslations('escapade', data.id, data as Record<string, unknown>);
    res.json(data);
  } catch (err) { next(err); }
};

const deleteEscapade = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = idParamsSchema.safeParse(req.params);
    if (!parsedParams.success) return res.status(400).json({ error: 'Identifiant invalide' });
    const { data, error } = await dbAdmin.from('escapades').delete().eq('id', parsedParams.data.id).select('id').maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Escapade introuvable' });
    res.status(204).send();
  } catch (err) { next(err); }
};

router.get('/', listEscapades);
publicRouter.get('/', listEscapades);
router.post('/', requireAdminAuth, requirePermission('escapades'), createEscapade);
router.put('/:id', requireAdminAuth, requirePermission('escapades'), updateEscapade);
router.delete('/:id', requireAdminAuth, requireSuperadmin, deleteEscapade);

adminRouter.post('/', requireAdminAuth, requirePermission('escapades'), createEscapade);
adminRouter.put('/:id', requireAdminAuth, requirePermission('escapades'), updateEscapade);
adminRouter.delete('/:id', requireAdminAuth, requireSuperadmin, deleteEscapade);

export default router;
