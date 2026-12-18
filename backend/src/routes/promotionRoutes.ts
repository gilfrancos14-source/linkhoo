import { Router, Request, Response, NextFunction } from 'express';
import { randomUUID } from 'crypto';
import { dbAdmin } from '../config/db';
import { requireAdminAuth } from '../middleware/requireAdminAuth';
import { requireSuperadmin } from '../middleware/adminPermissions';

const router = Router();
/** Canonique admin (monté sous /api/admin/promotions). */
export const adminRouter = Router();

type PromotionRow = {
  id: string;
  name: string;
  type: 'percentage' | 'fixed' | 'free_shipping';
  value: number;
  conditions: Record<string, unknown>;
  active: boolean;
  created_at: string;
  updated_at: string;
};

const COLS = 'id, name, type, value, conditions, active, created_at, updated_at';

function parseBody(body: any) {
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const type = body?.type;
  const value = Number(body?.value ?? 0);
  const conditions = body?.conditions && typeof body.conditions === 'object' && !Array.isArray(body.conditions)
    ? body.conditions as Record<string, unknown>
    : {};
  const active = typeof body?.active === 'boolean' ? body.active : true;

  if (!name) return { error: 'name requis' } as const;
  if (!['percentage', 'fixed', 'free_shipping'].includes(type)) return { error: 'type invalide' } as const;
  if (!Number.isFinite(value) || value < 0) return { error: 'value invalide' } as const;
  if (type === 'percentage' && value > 100) return { error: 'value invalide' } as const;
  return { data: { name, type, value, conditions, active } } as const;
}

const listPromotions = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const { data, error } = await dbAdmin.from('promotions').select(COLS).order('created_at', { ascending: false });
    if (error) throw error;
    res.json((data as PromotionRow[] | null) ?? []);
  } catch (err) { next(err); }
};

const getPromotion = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { data, error } = await dbAdmin.from('promotions').select(COLS).eq('id', req.params.id).maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Promotion introuvable' });
    res.json(data);
  } catch (err) { next(err); }
};

const createPromotion = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = parseBody(req.body);
    if ('error' in parsed) return res.status(400).json({ error: parsed.error });
    const now = new Date().toISOString();
    const row = { id: randomUUID(), ...parsed.data, created_at: now, updated_at: now };
    const { data, error } = await dbAdmin.from('promotions').insert(row).select(COLS).single();
    if (error) throw error;
    res.status(201).json(data);
  } catch (err) { next(err); }
};

const updatePromotion = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = parseBody(req.body);
    if ('error' in parsed) return res.status(400).json({ error: parsed.error });
    const { data, error } = await dbAdmin
      .from('promotions')
      .update({ ...parsed.data, updated_at: new Date().toISOString() })
      .eq('id', req.params.id)
      .select(COLS)
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Promotion introuvable' });
    res.json(data);
  } catch (err) { next(err); }
};

const disablePromotion = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { data, error } = await dbAdmin
      .from('promotions')
      .update({ active: false, updated_at: new Date().toISOString() })
      .eq('id', req.params.id)
      .select(COLS)
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Promotion introuvable' });
    res.json(data);
  } catch (err) { next(err); }
};

const validatePromotion = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.body?.promotionId ?? req.params.id ?? '');
    if (!id) return res.status(400).json({ error: 'promotionId requis' });
    const { data, error } = await dbAdmin.from('promotions').select(COLS).eq('id', id).maybeSingle();
    if (error) throw error;
    const promo = data as PromotionRow | null;
    if (!promo) return res.status(404).json({ valid: false, message: 'Promotion introuvable' });
    if (!promo.active) return res.json({ valid: false, message: 'Promotion inactive' });
    const validUntil = (promo.conditions as any)?.validUntil;
    if (validUntil && new Date(validUntil).getTime() < Date.now()) {
      return res.json({ valid: false, message: 'Promotion expirée' });
    }
    res.json({ valid: true, message: 'Promotion valide', promotion: promo });
  } catch (err) { next(err); }
};

const stats = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const { data, error } = await dbAdmin.from('promotions').select('id, active');
    if (error) throw error;
    const rows = (data as Array<{ id: string; active: boolean }> | null) ?? [];
    res.json({ totalPromotions: rows.length, activePromotions: rows.filter(r => r.active).length, totalApplications: 0, averageDiscount: 0, mostUsedPromotion: null });
  } catch (err) { next(err); }
};

// Legacy (déprécié, gardé pour compat) - protégé admin
router.get('/', requireAdminAuth, listPromotions);
router.get('/stats/usage', requireAdminAuth, stats);
router.get('/:id', requireAdminAuth, getPromotion);
router.post('/create', requireAdminAuth, requireSuperadmin, createPromotion);
router.post('/validate', requireAdminAuth, validatePromotion);
router.post('/apply', requireAdminAuth, requireSuperadmin, (_req: Request, res: Response) => {
  res.status(501).json({ error: 'Application promotion/réservation non intégrée (CRUD promotions disponible).' });
});
router.put('/:id', requireAdminAuth, requireSuperadmin, updatePromotion);
router.put('/:id/disable', requireAdminAuth, requireSuperadmin, disablePromotion);

// Admin canonique
adminRouter.get('/', listPromotions);
adminRouter.get('/stats/usage', stats);
adminRouter.get('/:id', getPromotion);
adminRouter.post('/create', requireSuperadmin, createPromotion);
adminRouter.post('/validate', validatePromotion);
adminRouter.post('/apply', requireSuperadmin, (_req: Request, res: Response) => {
  res.status(501).json({ error: 'Application promotion/réservation non intégrée (CRUD promotions disponible).' });
});
adminRouter.put('/:id', requireSuperadmin, updatePromotion);
adminRouter.put('/:id/disable', requireSuperadmin, disablePromotion);

export default router;
