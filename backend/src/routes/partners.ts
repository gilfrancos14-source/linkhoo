import { Router, Request, Response, NextFunction } from 'express';
import { randomUUID } from 'crypto';
import { supabaseAdmin } from '../config/supabase';
import { requireClerkAuth } from '../middleware/clerkAuth';
import { requirePrincipal } from '../middleware/requirePrincipal';
import {
  idParamsSchema,
  partnerCreateSchema,
  partnerUpdateSchema,
} from '../validations/partner';
import { fetchAllRows } from '../utils/fetchAll';

const router = Router();

/**
 * Contacts privés du gérant principal.
 *
 * Un partenaire n'a pas de compte : c'est uniquement un nom + un numéro que
 * le principal enregistre lorsqu'il publie un appartement. Ces routes sont
 * donc toutes protégées par `requirePrincipal`, et `phone` n'apparaît dans
 * aucune réponse publique (ROOM_COLUMNS / GERANT_COLUMNS).
 */

// Colonnes renvoyées au principal uniquement. `phone` est volontairement
// présent ici : le principal doit pouvoir consulter le numéro qu'il a saisi.
const PARTNER_COLUMNS = 'id, manager_id, nom, prenom, phone, email, created_at, updated_at';

router.get('/', requireClerkAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const managerId = await requirePrincipal(req, res);
    if (!managerId) return;
    const data = await fetchAllRows<any>((from, to) =>
      supabaseAdmin
        .from('partners')
        .select(PARTNER_COLUMNS)
        .eq('manager_id', managerId)
        .order('created_at', { ascending: false })
        .range(from, to),
    );
    res.json(data);
  } catch (err) {
    next(err);
  }
});

router.post('/', requireClerkAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const managerId = await requirePrincipal(req, res);
    if (!managerId) return;
    const parsed = partnerCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Données du partenaire invalides' });
    }
    const { data, error } = await supabaseAdmin
      .from('partners')
      .insert({
        id: randomUUID(),
        manager_id: managerId,
        nom: parsed.data.nom,
        prenom: parsed.data.prenom ?? null,
        phone: parsed.data.phone,
        email: parsed.data.email ?? null,
      })
      .select(PARTNER_COLUMNS)
      .single();
    if (error) throw error;
    res.status(201).json(data);
  } catch (err) {
    next(err);
  }
});

router.get('/:id', requireClerkAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const managerId = await requirePrincipal(req, res);
    if (!managerId) return;
    const parsedParams = idParamsSchema.safeParse(req.params);
    if (!parsedParams.success) return res.status(400).json({ error: 'Identifiant invalide' });

    const { data, error } = await supabaseAdmin
      .from('partners')
      .select(PARTNER_COLUMNS)
      .eq('id', parsedParams.data.id)
      .eq('manager_id', managerId)
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Partenaire introuvable' });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

router.patch('/:id', requireClerkAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const managerId = await requirePrincipal(req, res);
    if (!managerId) return;
    const parsedParams = idParamsSchema.safeParse(req.params);
    const parsed = partnerUpdateSchema.safeParse(req.body);
    if (!parsedParams.success || !parsed.success || Object.keys(parsed.data).length === 0) {
      return res.status(400).json({ error: 'Données du partenaire invalides' });
    }

    const { data, error } = await supabaseAdmin
      .from('partners')
      .update({ ...parsed.data, updated_at: new Date().toISOString() })
      .eq('id', parsedParams.data.id)
      .eq('manager_id', managerId)
      .select(PARTNER_COLUMNS)
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Partenaire introuvable' });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', requireClerkAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const managerId = await requirePrincipal(req, res);
    if (!managerId) return;
    const parsedParams = idParamsSchema.safeParse(req.params);
    if (!parsedParams.success) return res.status(400).json({ error: 'Identifiant invalide' });

    // `rooms.partner_id` est en ON DELETE SET NULL : supprimer un contact ne
    // supprime pas les annonces, il retire seulement la relation privée.
    const { data, error } = await supabaseAdmin
      .from('partners')
      .delete()
      .eq('id', parsedParams.data.id)
      .eq('manager_id', managerId)
      .select('id')
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Partenaire introuvable' });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

export default router;
