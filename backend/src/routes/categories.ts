import { Router, Request, Response, NextFunction } from 'express';
import { randomUUID } from 'crypto';
import { dbAdmin, dbPublic } from '../config/db';
import { requireAdminAuth } from '../middleware/requireAdminAuth';
import { requirePermission } from '../middleware/adminPermissions';
import { idParamsSchema, marketQuerySchema } from '../validations/common';
import { categoryCreateSchema, categoryUpdateSchema } from '../validations/category';
import { CATEGORY_COLUMNS } from '../utils/selects';
import { attachTranslations, enqueueTranslations, resolveLocale } from '../i18n/translations';

const router = Router();
/** Surface publique : lectures uniquement. */
export const publicRouter = Router();
/** Surface admin : écritures sécurisées. */
export const adminRouter = Router();

const listCategories = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedQuery = marketQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) return res.status(400).json({ error: 'Paramètres invalides' });
    let query = dbPublic.from('categories').select(CATEGORY_COLUMNS);
    if (parsedQuery.data.market) query = query.eq('market', parsedQuery.data.market);
    const { data, error } = await query;
    if (error) throw error;
    res.json(await attachTranslations(data ?? [], 'category', resolveLocale(req.query.lang)));
  } catch (err) { next(err); }
};

const createCategory = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedBody = categoryCreateSchema.safeParse(req.body);
    if (!parsedBody.success) return res.status(400).json({ error: 'Données de catégorie invalides' });
    const { data, error } = await dbAdmin
      .from('categories')
      .insert({ id: randomUUID(), ...parsedBody.data })
      .select(CATEGORY_COLUMNS)
      .single();
    if (error) throw error;
    if (data?.id) void enqueueTranslations('category', data.id, data as Record<string, unknown>);
    res.status(201).json(data);
  } catch (err) { next(err); }
};

const updateCategory = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = idParamsSchema.safeParse(req.params);
    const parsedBody = categoryUpdateSchema.safeParse(req.body);
    if (!parsedParams.success || !parsedBody.success || Object.keys(parsedBody.data).length === 0) {
      return res.status(400).json({ error: 'Données de catégorie invalides' });
    }
    const { data, error } = await dbAdmin
      .from('categories')
      .update(parsedBody.data)
      .eq('id', parsedParams.data.id)
      .select(CATEGORY_COLUMNS)
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Catégorie introuvable' });
    void enqueueTranslations('category', data.id, data as Record<string, unknown>);
    res.json(data);
  } catch (err) { next(err); }
};

const deleteCategory = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = idParamsSchema.safeParse(req.params);
    if (!parsedParams.success) return res.status(400).json({ error: 'Identifiant invalide' });
    const { data, error } = await dbAdmin
      .from('categories')
      .delete()
      .eq('id', parsedParams.data.id)
      .select('id')
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Catégorie introuvable' });
    res.status(204).send();
  } catch (err) { next(err); }
};

router.get('/', listCategories);
publicRouter.get('/', listCategories);

// Legacy writes (sécurisées admin) - alias conservés
router.post('/', requireAdminAuth, requirePermission('categories'), createCategory);
router.put('/:id', requireAdminAuth, requirePermission('categories'), updateCategory);
router.delete('/:id', requireAdminAuth, requirePermission('categories'), deleteCategory);

// Canonique admin
adminRouter.post('/', requireAdminAuth, requirePermission('categories'), createCategory);
adminRouter.put('/:id', requireAdminAuth, requirePermission('categories'), updateCategory);
adminRouter.delete('/:id', requireAdminAuth, requirePermission('categories'), deleteCategory);

export default router;
