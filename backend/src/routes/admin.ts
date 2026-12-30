import { Router, Request, Response, NextFunction } from 'express';
import { randomUUID } from 'crypto';
import bcrypt from 'bcrypt';
import { dbAdmin } from '../config/db';
import { publishNotificationChanged } from '../utils/realtime';
import { sendClientNotificationEmail } from '../services/mailer';
import { requireAdminAuth, signAdminToken } from '../middleware/requireAdminAuth';
import { getLegacyAliasStats } from '../http/legacy';
import { requirePermission, requireSuperadmin } from '../middleware/adminPermissions';
import { ADMIN_PERMISSIONS } from '../config/adminPermissions';
import {
  adminLoginSchema,
  adminChangePasswordSchema,
  adminReservationsQuerySchema,
  adminCreateSchema,
  adminUpdateSchema,
} from '../validations/admin';
import { idParamsSchema } from '../validations/common';
import { verificationReviewSchema, verificationRejectSchema } from '../validations/gerant';
import { isQualifiedGerant } from '../utils/gerantQualification';
import { fetchAllRows } from '../utils/fetchAll';
import { isMarketCode } from '../config/markets';
import { isAccessibleVerificationPath } from '../utils/verificationStorage';
import { GERANT_COLUMNS, VERIFICATION_DOCUMENT_COLUMNS } from '../utils/gerantSelect';
import { NOTIFICATION_COLUMNS, ROOM_COLUMNS } from '../utils/selects';
import {
  ADMIN_COOKIE_NAME,
  adminCookieClearOptions,
  adminCookieOptions,
} from '../utils/adminCookie';
import { logAdminAction } from '../utils/adminAudit';
import { saveCorrection } from '../i18n/corrections';
import { setPayoutVerification } from '../payments/service/payout';
import { setDriverPayoutVerification } from '../services/driverPayouts';
import {
  createAdminRefund,
  listAdminRefunds,
  retryAdminRefund,
  syncAdminRefund,
} from '../payments/service/refundAdmin';
import { PaymentServiceError } from '../payments/errors';
import { PawapayConfigError } from '../payments/pawapay/config';
import { CinetpayConfigError } from '../payments/cinetpay/config';
import { CinetpayApiError } from '../payments/cinetpay/client';
import { PawapayApiError } from '../payments/pawapay/client';
import { payoutVerificationSchema } from '../validations/payments';
import { listAdminPayouts, retryAdminPayout } from '../payments/service/payoutAdmin';
import { notifyGerantPayoutRetry } from '../services/gerantNotifications';
import { z } from 'zod';
import adminDriversRoutes from './admin-drivers';
import { adminRouter as locationAdminRouter } from './location-tracking';
import uploadRouter from './upload';
import { adminRouter as categoriesAdminRouter } from './categories';
import { adminRouter as bannersAdminRouter } from './banners';
import { adminRouter as eventsAdminRouter } from './events';
import { adminRouter as tourismAdminRouter } from './tourism';
import { adminRouter as escapadesAdminRouter } from './escapades';
import { adminRouter as promotionsAdminRouter } from './promotionRoutes';
import adminTaxiSettingsRouter from './admin-taxi-settings';
import adminPaymentProvidersRouter from './admin/paymentProviders';
import adminDistanceProviderRouter from './admin/distanceProvider';

const promoGroupSchema = z.object({
  promo_group: z.enum(['promo_15', 'promo_10', 'promo_5']).nullable(),
  promo_start: z.string().nullable().optional(),
  promo_end: z.string().nullable().optional(),
}).strict();

const router = Router();
router.use('/', adminTaxiSettingsRouter);

type GerantGeoFields = {
  /** Pays résolu AU BOOTSTRAP et stocké en base (aucun appel réseau ici). */
  signup_country?: string | null;
  signup_country_name?: string | null;
  market?: string | null;
};

type GerantGeoEnrichment = {
  signup_country: string | null;
  signup_country_name: string | null;
  ip_market_mismatch: boolean;
};

/** Indice géographique partagé entre la liste des gérants et la file de
 * vérification. Le pays est une donnée stockée à l'inscription : l'admin ne
 * fait aucune résolution IP, donc aucun appel au service geoIP et aucun quota à
 * respecter, quelle que soit la taille de la liste.
 */
function withSignupCountry<T extends GerantGeoFields>(
  rows: readonly T[],
): Array<T & GerantGeoEnrichment> {
  return rows.map((row) => {
    const country = row.signup_country ?? null;
    return {
      ...row,
      signup_country: country,
      signup_country_name: row.signup_country_name ?? null,
      // Vrai si le pays de l'IP diffère du marché déclaré.
      ip_market_mismatch: Boolean(
        country && row.market && country.toUpperCase() !== row.market.toUpperCase(),
      ),
    };
  });
}

router.post('/login', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = adminLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Données invalides' });
    }

    const { data: admin, error } = await dbAdmin
      .from('admins')
      .select('id, email, password_hash, nom, prenom')
      .eq('email', parsed.data.email)
      .maybeSingle();

    if (error) throw error;
    if (!admin) {
      logAdminAction({
        adminEmail: parsed.data.email,
        action: 'login_failed',
        method: 'POST',
        path: req.originalUrl,
        status: 401,
        ip: req.ip ?? null,
        userAgent: req.get('user-agent') ?? null,
      });
      return res.status(401).json({ error: 'Email ou mot de passe incorrect' });
    }

    const valid = await bcrypt.compare(parsed.data.password, admin.password_hash);
    if (!valid) {
      logAdminAction({
        adminId: admin.id,
        adminEmail: admin.email,
        action: 'login_failed',
        method: 'POST',
        path: req.originalUrl,
        status: 401,
        ip: req.ip ?? null,
        userAgent: req.get('user-agent') ?? null,
      });
      return res.status(401).json({ error: 'Email ou mot de passe incorrect' });
    }

    // F4 : le jeton part uniquement en cookie HttpOnly ; il n'apparaît jamais
    // dans le corps de la réponse (donc jamais dans une variable JS).
    res.cookie(
      ADMIN_COOKIE_NAME,
      signAdminToken({ adminId: admin.id, email: admin.email }),
      adminCookieOptions(),
    );
    logAdminAction({
      adminId: admin.id,
      adminEmail: admin.email,
      action: 'login',
      method: 'POST',
      path: req.originalUrl,
      status: 200,
      ip: req.ip ?? null,
      userAgent: req.get('user-agent') ?? null,
    });
    res.json({ admin: { id: admin.id, email: admin.email, nom: admin.nom, prenom: admin.prenom } });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', (_req: Request, res: Response) => {
  res.clearCookie(ADMIN_COOKIE_NAME, adminCookieClearOptions());
  res.json({ ok: true });
});

router.get('/legacy-alias-stats', requireAdminAuth, requirePermission('stats'), (_req: Request, res: Response) => {
  res.json({ generated_at: new Date().toISOString(), aliases: getLegacyAliasStats() });
});

router.get('/stats', requireAdminAuth, requirePermission('stats'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const period = z.enum(['all', 'month', 'quarter', 'year']).safeParse(req.query.period ?? 'all');
    if (!period.success) {
      return res.status(400).json({ error: 'Période invalide' });
    }
    // Agrégats calculés en SQL par la RPC (P1 #7) : plus de chargement des
    // tables gerants/rooms/reservations entières en mémoire. La période est
    // transmise à la fonction pour borner les comptages et le CA.
    const { data, error } = await dbAdmin.rpc('admin_stats', { p_period: period.data });
    if (error) throw error;
    res.json(data);
  } catch (err) {
    next(err);
  }
});

/** Traductions automatiques à revoir (aller-retour douteux). */
router.get('/translations/review', requireAdminAuth, requirePermission('stats'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const locale = z.enum(['en', 'es']).safeParse(req.query.locale ?? 'en');
    if (!locale.success) return res.status(400).json({ error: 'Langue invalide' });

    // On ne remonte que les contenus signalés par l'aller-retour du worker,
    // pas toutes les traductions automatiques.
    const { data: flagged, error: jobsError } = await (dbAdmin as any)
      .from('translation_jobs')
      .select('entity_type, entity_id')
      .eq('status', 'review')
      .eq('locale', locale.data)
      .order('id', { ascending: false })
      .limit(100);
    if (jobsError) throw jobsError;

    const ids = [...new Set((flagged ?? []).map((job: any) => job.entity_id))] as string[];
    if (ids.length === 0) {
      res.json([]);
      return;
    }

    const { data, error } = await (dbAdmin as any)
      .from('translations')
      .select('entity_type, entity_id, locale, field, value, status, source_hash, updated_at')
      .eq('locale', locale.data)
      .in('entity_id', ids)
      .order('updated_at', { ascending: false })
      .limit(200);
    if (error) throw error;
    res.json(data ?? []);
  } catch (err) {
    next(err);
  }
});

/** Termes du glossaire (le worker les protège avant traduction). */
router.get('/translations/glossary', requireAdminAuth, requirePermission('stats'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const locale = z.enum(['en', 'es']).safeParse(req.query.locale ?? 'en');
    if (!locale.success) return res.status(400).json({ error: 'Langue invalide' });
    const { data, error } = await (dbAdmin as any)
      .from('translation_glossary')
      .select('source_term, target_term')
      .eq('locale', locale.data)
      .order('source_term', { ascending: true });
    if (error) throw error;
    res.json(data ?? []);
  } catch (err) {
    next(err);
  }
});

router.put('/translations/glossary', requireAdminAuth, requirePermission('stats'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = z
      .object({
        sourceTerm: z.string().trim().min(1).max(200),
        locale: z.enum(['en', 'es']),
        targetTerm: z.string().trim().min(1).max(200),
      })
      .strict()
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Terme invalide' });
    const { error } = await (dbAdmin as any)
      .from('translation_glossary')
      .upsert({
        source_term: parsed.data.sourceTerm,
        locale: parsed.data.locale,
        target_term: parsed.data.targetTerm,
        updated_at: new Date().toISOString(),
      });
    if (error) throw error;
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

/** Correction définitive d'une traduction par un administrateur. */
router.put('/translations', requireAdminAuth, requirePermission('stats'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = z
      .object({
        entityType: z.enum(['room', 'category', 'banner', 'event', 'destination', 'escapade']),
        entityId: z.string().trim().min(1).max(200),
        locale: z.enum(['en', 'es']),
        field: z.string().trim().min(1).max(50),
        value: z.string().trim().min(1).max(2000),
      })
      .strict()
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Correction invalide' });

    await saveCorrection(
      parsed.data.entityType,
      parsed.data.entityId,
      parsed.data.locale,
      parsed.data.field,
      parsed.data.value,
    );
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

router.get('/me', requireAdminAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { data, error } = await dbAdmin
      .from('admins')
      .select('id, email, nom, prenom, is_superadmin, permissions')
      .eq('id', req.admin!.adminId)
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Admin introuvable' });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

router.post('/change-password', requireAdminAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = adminChangePasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Données invalides', details: parsed.error.flatten() });
    }

    const { data: admin, error: fetchError } = await dbAdmin
      .from('admins')
      .select('id, password_hash')
      .eq('id', req.admin!.adminId)
      .maybeSingle();
    if (fetchError) throw fetchError;
    if (!admin) return res.status(404).json({ error: 'Admin introuvable' });

    const valid = await bcrypt.compare(parsed.data.currentPassword, admin.password_hash);
    if (!valid) return res.status(401).json({ error: 'Mot de passe actuel incorrect' });

    const newHash = await bcrypt.hash(parsed.data.newPassword, 12);
    const { error: updateError } = await dbAdmin
      .from('admins')
      .update({ password_hash: newHash, updated_at: new Date().toISOString() })
      .eq('id', admin.id);
    if (updateError) throw updateError;

    res.json({ message: 'Mot de passe modifié avec succès' });
  } catch (err) {
    next(err);
  }
});

// ── Équipe : comptes administrateurs (superadmin uniquement) ──

// Jamais password_hash en réponse : le hash ne quitte jamais la base.
const ADMIN_PUBLIC_COLUMNS = 'id, email, nom, prenom, is_superadmin, permissions, created_at, updated_at';

router.get('/admins/permissions', requireAdminAuth, (_req: Request, res: Response) => {
  res.json(ADMIN_PERMISSIONS);
});

router.get('/admins', requireAdminAuth, requireSuperadmin, async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const { data, error } = await dbAdmin
      .from('admins')
      .select(ADMIN_PUBLIC_COLUMNS)
      .order('created_at', { ascending: true });
    if (error) throw error;
    res.json(Array.isArray(data) ? data : []);
  } catch (err) {
    next(err);
  }
});

router.post('/admins', requireAdminAuth, requireSuperadmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = adminCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Données invalides', details: parsed.error.flatten() });
    }
    const { email, password, nom, prenom, permissions } = parsed.data;

    const { data: existing, error: checkError } = await dbAdmin
      .from('admins')
      .select('id')
      .eq('email', email)
      .maybeSingle();
    if (checkError) throw checkError;
    if (existing) return res.status(409).json({ error: 'Un compte existe déjà avec cet email' });

    const { data, error } = await dbAdmin
      .from('admins')
      .insert({
        id: randomUUID(),
        email,
        password_hash: await bcrypt.hash(password, 12),
        nom,
        prenom,
        permissions,
        is_superadmin: false,
      })
      .select(ADMIN_PUBLIC_COLUMNS)
      .single();
    if (error) throw error;
    res.status(201).json(data);
  } catch (err) {
    next(err);
  }
});

router.patch('/admins/:id', requireAdminAuth, requireSuperadmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = idParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return res.status(400).json({ error: 'Identifiant invalide' });
    }
    const { id } = parsedParams.data;

    const parsedBody = adminUpdateSchema.safeParse(req.body);
    if (!parsedBody.success) {
      return res.status(400).json({ error: 'Données invalides', details: parsedBody.error.flatten() });
    }
    const body = parsedBody.data;

    const { data: target, error: fetchError } = await dbAdmin
      .from('admins')
      .select('id, is_superadmin')
      .eq('id', id)
      .maybeSingle();
    if (fetchError) throw fetchError;
    if (!target) return res.status(404).json({ error: 'Compte introuvable' });

    if (body.email) {
      const { data: clash, error: clashError } = await dbAdmin
        .from('admins')
        .select('id')
        .eq('email', body.email)
        .neq('id', id)
        .maybeSingle();
      if (clashError) throw clashError;
      if (clash) return res.status(409).json({ error: 'Un compte existe déjà avec cet email' });
    }

    // Retrait du statut : impossible de descendre le dernier superadmin.
    if (body.is_superadmin === false && target.is_superadmin) {
      const { data: supers, error: superError } = await dbAdmin
        .from('admins')
        .select('id')
        .eq('is_superadmin', true);
      if (superError) throw superError;
      const rows = Array.isArray(supers) ? supers : [];
      if (rows.length <= 1) {
        return res.status(409).json({ error: 'Impossible de retirer le statut du dernier superadmin' });
      }
    }

    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (body.email !== undefined) updates.email = body.email;
    if (body.nom !== undefined) updates.nom = body.nom;
    if (body.prenom !== undefined) updates.prenom = body.prenom;
    if (body.permissions !== undefined) updates.permissions = body.permissions;
    if (body.is_superadmin !== undefined) updates.is_superadmin = body.is_superadmin;
    if (body.password !== undefined) updates.password_hash = await bcrypt.hash(body.password, 12);

    const { data, error } = await dbAdmin
      .from('admins')
      .update(updates)
      .eq('id', id)
      .select(ADMIN_PUBLIC_COLUMNS)
      .single();
    if (error) throw error;
    res.json(data);
  } catch (err) {
    next(err);
  }
});

router.delete('/admins/:id', requireAdminAuth, requireSuperadmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = idParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return res.status(400).json({ error: 'Identifiant invalide' });
    }
    const { id } = parsedParams.data;

    if (id === req.admin!.adminId) {
      return res.status(400).json({ error: 'Vous ne pouvez pas supprimer votre propre compte' });
    }

    const { data: target, error: fetchError } = await dbAdmin
      .from('admins')
      .select('id, is_superadmin')
      .eq('id', id)
      .maybeSingle();
    if (fetchError) throw fetchError;
    if (!target) return res.status(404).json({ error: 'Compte introuvable' });

    if (target.is_superadmin) {
      const { data: supers, error: superError } = await dbAdmin
        .from('admins')
        .select('id')
        .eq('is_superadmin', true);
      if (superError) throw superError;
      const rows = Array.isArray(supers) ? supers : [];
      if (rows.length <= 1) {
        return res.status(409).json({ error: 'Impossible de supprimer le dernier superadmin' });
      }
    }

    const { error: deleteError } = await dbAdmin.from('admins').delete().eq('id', id);
    if (deleteError) throw deleteError;
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

// ── Gerants CRUD ──

router.get('/gerants', requireAdminAuth, requirePermission('gerants'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { market, verification_status } = req.query;

    const runQuery = (from: number, to: number) => {
      let query = dbAdmin
        .from('gerants')
        .select(GERANT_COLUMNS)
        .order('created_at', { ascending: false })
        // created_at n'est pas unique : sans second critère, deux pages
        // peuvent se chevaucher ou se sauter des lignes.
        .order('id', { ascending: true });

      if (typeof market === 'string' && isMarketCode(market)) {
        query = query.eq('market', market);
      }
      // Un seul axe de filtrage sur l'état de vérification : `verification_status`.
      // Les anciens paramètres `pending` / `verified` n'étaient envoyés par aucun
      // client et couvraient la même information, retirés pour éviter deux
      // façons contradictoires de filtrer.
      if (verification_status && typeof verification_status === 'string') {
        query = query.eq('verification_status', verification_status);
      }

      return query.range(from, to);
    };

    const data = await fetchAllRows<any>(runQuery);
    res.json(withSignupCountry(data));
  } catch (err) {
    next(err);
  }
});

/**
 * Approbation d'une vérification — logique partagée entre l'endpoint historique
 * `/verify` et `/approve-verification`.
 *
 * L'update est CONDITIONNEL sur le statut (anti-TOCTOU) : deux admins ne peuvent
 * pas approuver la même demande en parallèle, et une approbation ne peut pas
 * écraser une demande revenue à `none` entre la lecture et l'écriture.
 *
 * Retourne :
 *   - { status: 404 } si le gérant n'existe pas ;
 *   - { status: 400 } si aucune demande n'est en cours (ou déjà traitée) ;
 *   - { status: 200, gerant } sinon.
 */
async function performApproval(
  id: string,
): Promise<
  | { status: 404; gerant?: undefined }
  | { status: 400; gerant?: undefined }
  | { status: 200; gerant: Record<string, unknown> }
> {
  const { data: gerant, error: fetchError } = await dbAdmin
    .from('gerants')
    .select('id, clerk_user_id, verification_status')
    .eq('id', id)
    .maybeSingle();
  if (fetchError) throw fetchError;
  if (!gerant) return { status: 404 };

  const now = new Date().toISOString();
  // Condition portée par l'UPDATE : l'état est vérifié atomiquement en base.
  const { data, error } = await dbAdmin
    .from('gerants')
    .update({
      is_verified: true,
      verified_at: now,
      verification_status: 'approved',
      verification_rejection_reason: null,
      verification_reviewed_at: now,
      updated_at: now,
    })
    .eq('id', id)
    .in('verification_status', ['pending', 'under_review'])
    .select(GERANT_COLUMNS)
    .maybeSingle();
  if (error) throw error;
  if (!data) return { status: 400 }; // statut changé entre la lecture et l'écriture

  await dbAdmin.from('notifications').insert({
    id: randomUUID(),
    type: 'verification_approved',
    room_title: null,
    room_id: null,
    client_name: null,
    client_email: null,
    client_phone: null,
    message: 'Votre compte a été vérifié avec succès',
    gerant_id: gerant.clerk_user_id,
  });
  void publishNotificationChanged('admin', 'gerant');

  return { status: 200, gerant: data as Record<string, unknown> };
}

// Endpoint historique conservé pour compatibilité : il délègue désormais au
// même workflow complet que `/approve-verification` (statut cohérent + notification).
router.patch('/gerants/:id/verify', requireAdminAuth, requirePermission('gerants'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = idParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return res.status(400).json({ error: 'Identifiant invalide' });
    }
    const result = await performApproval(parsedParams.data.id);
    if (result.status === 404) return res.status(404).json({ error: 'Gérant introuvable' });
    if (result.status === 400) return res.status(400).json({ error: 'Aucune demande de vérification en cours' });
    res.json(result.gerant);
    return;
  } catch (err) {
    next(err);
  }
});

router.patch('/gerants/:id/revoke-verification', requireAdminAuth, requirePermission('gerants'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = idParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return res.status(400).json({ error: 'Identifiant invalide' });
    }
    const { id } = parsedParams.data;

    // Récupérer le propriétaire pour la notification (le gérant doit savoir
    // pourquoi il perd l'accès, plutôt que d'être déconnecté sans explication).
    const { data: current, error: fetchError } = await dbAdmin
      .from('gerants')
      .select('clerk_user_id, is_verified')
      .eq('id', id)
      .maybeSingle();
    if (fetchError) throw fetchError;
    if (!current) return res.status(404).json({ error: 'Gérant introuvable' });

    const { data, error } = await dbAdmin
      .from('gerants')
      .update({
        is_verified: false,
        verified_at: null,
        verification_status: 'none',
        verification_rejection_reason: null,
        verification_submitted_at: null,
        verification_reviewed_at: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select(GERANT_COLUMNS)
      .single();
    if (error) throw error;

    // Remettre les pièces en file d'attente pour une éventuelle nouvelle
    // soumission : un document `approved` sinon resterait marqué approuvé
    // alors que le compte vérifié vient d'être révoqué.
    await dbAdmin
      .from('verification_documents')
      .update({
        status: 'pending',
        rejection_reason: null,
        reviewed_by: null,
        reviewed_at: null,
      })
      .eq('gerant_id', id);

    if (current.is_verified) {
      await dbAdmin.from('notifications').insert({
        id: randomUUID(),
        type: 'verification_rejected',
        room_title: null,
        room_id: null,
        client_name: null,
        client_email: null,
        client_phone: null,
        message: 'La vérification de votre compte a été révoquée. Contactez le support pour en savoir plus.',
        gerant_id: current.clerk_user_id,
      });
      void publishNotificationChanged('admin', 'gerant');
    }

    res.json(data);
  } catch (err) {
    next(err);
  }
});

/**
 * Désigner (ou retirer) le gérant principal.
 *
 * Le principal est le seul compte autorisé à enregistrer des contacts
 * partenaires (numéros privés) et à publier des appartements sur tous les
 * marchés. Cette permission se désactive ici si besoin.
 */
router.patch('/gerants/:id/principal', requireAdminAuth, requirePermission('gerants'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = idParamsSchema.safeParse(req.params);
    const parsedBody = z
      .object({
        principal_scope: z.enum(['none', 'market', 'global']).optional(),
        is_principal: z.boolean().optional(),
      })
      .strict()
      .safeParse(req.body);
    if (!parsedParams.success || !parsedBody.success) {
      return res.status(400).json({ error: 'Données invalides' });
    }

    const requestedScope = parsedBody.data.principal_scope
      ?? (typeof parsedBody.data.is_principal === 'boolean'
        ? (parsedBody.data.is_principal ? 'global' : 'none')
        : null);
    if (!requestedScope) {
      return res.status(400).json({ error: 'principal_scope requis' });
    }

    const { data: target, error: targetError } = await dbAdmin
      .from('gerants')
      .select('id, market')
      .eq('id', parsedParams.data.id)
      .maybeSingle();
    if (targetError) throw targetError;
    if (!target) return res.status(404).json({ error: 'Gérant introuvable' });

    if (requestedScope === 'global') {
      const { error: clearGlobalError } = await dbAdmin
        .from('gerants')
        .update({ principal_scope: 'none', is_principal: false })
        .eq('principal_scope', 'global')
        .neq('id', target.id);
      if (clearGlobalError) throw clearGlobalError;
    }

    if (requestedScope === 'market') {
      const { error: clearMarketError } = await dbAdmin
        .from('gerants')
        .update({ principal_scope: 'none', is_principal: false })
        .eq('principal_scope', 'market')
        .eq('market', target.market)
        .neq('id', target.id);
      if (clearMarketError) throw clearMarketError;
    }

    const { data, error } = await dbAdmin
      .from('gerants')
      .update({
        principal_scope: requestedScope,
        is_principal: requestedScope !== 'none',
        updated_at: new Date().toISOString(),
      })
      .eq('id', parsedParams.data.id)
      .select(GERANT_COLUMNS)
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Gérant introuvable' });

    res.json(data);
  } catch (err) {
    next(err);
  }
});

router.get('/gerants/:id/documents', requireAdminAuth, requirePermission('gerants'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = idParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return res.status(400).json({ error: 'Identifiant invalide' });
    }

    const { data: gerant, error: fetchError } = await dbAdmin
      .from('gerants')
      .select('id, clerk_user_id')
      .eq('id', parsedParams.data.id)
      .maybeSingle();
    if (fetchError) throw fetchError;
    if (!gerant) return res.status(404).json({ error: 'Gérant introuvable' });

    const { data, error } = await dbAdmin
      .from('verification_documents')
      .select(VERIFICATION_DOCUMENT_COLUMNS)
      .eq('gerant_id', parsedParams.data.id)
      .order('created_at', { ascending: true });
    if (error) throw error;

    const docsWithFreshUrls = await Promise.all(
      (data || []).map(async (doc: any) => {
        // Ne signe que les chemins appartenant à ce gérant : une ligne héritée
        // pointant vers un autre préfixe ne doit pas devenir lisible par
        // l'admin via une URL signée fraîche.
        if (!isAccessibleVerificationPath(doc.file_path, gerant.clerk_user_id)) {
          return { ...doc, file_url: null };
        }
        const { data: signData } = await dbAdmin.storage
          .from('verification-docs')
          .createSignedUrl(doc.file_path, 3600);
        // Jamais de fallback sur `doc.file_url` : ce champ a pu être fourni par
        // le gérant et ferait charger une URL externe arbitraire par le
        // navigateur de l'admin (fuite d'IP / hameçonnage).
        return { ...doc, file_url: signData?.signedUrl ?? null };
      })
    );
    res.json(docsWithFreshUrls);
  } catch (err) {
    next(err);
  }
});

router.patch('/documents/:docId/review', requireAdminAuth, requirePermission('gerants'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const docId = req.params.docId;
    if (!docId) {
      return res.status(400).json({ error: 'Identifiant invalide' });
    }

    const parsedBody = verificationReviewSchema.safeParse(req.body);
    if (!parsedBody.success) {
      return res.status(400).json({ error: 'Données invalides', details: parsedBody.error.flatten() });
    }

    const { data: doc, error: fetchError } = await dbAdmin
      .from('verification_documents')
      .select('id, gerant_id')
      .eq('id', docId)
      .maybeSingle();
    if (fetchError) throw fetchError;
    if (!doc) return res.status(404).json({ error: 'Document introuvable' });

    const { data, error } = await dbAdmin
      .from('verification_documents')
      .update({
        status: parsedBody.data.status,
        rejection_reason: parsedBody.data.rejection_reason || null,
        reviewed_by: req.admin!.email,
        reviewed_at: new Date().toISOString(),
      })
      .eq('id', docId)
      .select(VERIFICATION_DOCUMENT_COLUMNS)
      .single();
    if (error) throw error;
    res.json(data);
  } catch (err) {
    next(err);
  }
});

router.patch('/gerants/:id/start-review', requireAdminAuth, requirePermission('gerants'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = idParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return res.status(400).json({ error: 'Identifiant invalide' });
    }

    const { data: gerant, error: fetchError } = await dbAdmin
      .from('gerants')
      .select('id, verification_status')
      .eq('id', parsedParams.data.id)
      .maybeSingle();
    if (fetchError) throw fetchError;
    if (!gerant) return res.status(404).json({ error: 'Gérant introuvable' });

    if (gerant.verification_status !== 'pending') {
      return res.status(400).json({ error: 'Seules les demandes en attente peuvent être mises en révision' });
    }

    const { data, error } = await dbAdmin
      .from('gerants')
      .update({
        verification_status: 'under_review',
        updated_at: new Date().toISOString(),
      })
      .eq('id', parsedParams.data.id)
      // Condition atomique : deux admins ne peuvent pas lancer la même revue.
      .eq('verification_status', 'pending')
      .select(GERANT_COLUMNS)
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(400).json({ error: 'La demande n’est plus en attente' });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

router.patch('/gerants/:id/approve-verification', requireAdminAuth, requirePermission('gerants'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = idParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return res.status(400).json({ error: 'Identifiant invalide' });
    }
    const result = await performApproval(parsedParams.data.id);
    if (result.status === 404) return res.status(404).json({ error: 'Gérant introuvable' });
    if (result.status === 400) return res.status(400).json({ error: 'Aucune demande de vérification en cours' });
    res.json(result.gerant);
    return;
  } catch (err) {
    next(err);
  }
});

router.patch('/gerants/:id/reject-verification', requireAdminAuth, requirePermission('gerants'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = idParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return res.status(400).json({ error: 'Identifiant invalide' });
    }

    const parsedBody = verificationRejectSchema.safeParse(req.body);
    if (!parsedBody.success) {
      return res.status(400).json({ error: 'Données invalides', details: parsedBody.error.flatten() });
    }

    const { data: gerant, error: fetchError } = await dbAdmin
      .from('gerants')
      .select('id, clerk_user_id, verification_status')
      .eq('id', parsedParams.data.id)
      .maybeSingle();
    if (fetchError) throw fetchError;
    if (!gerant) return res.status(404).json({ error: 'Gérant introuvable' });

    if (gerant.verification_status !== 'pending' && gerant.verification_status !== 'under_review') {
      return res.status(400).json({ error: 'Aucune demande de vérification en cours' });
    }

    const now = new Date().toISOString();
    const { data, error } = await dbAdmin
      .from('gerants')
      .update({
        is_verified: false,
        verified_at: null,
        verification_status: 'rejected',
        verification_rejection_reason: parsedBody.data.rejection_reason,
        verification_reviewed_at: now,
        updated_at: now,
      })
      .eq('id', parsedParams.data.id)
      // Condition atomique : ne pas écraser une décision prise entre la
      // lecture et l'écriture (anti-TOCTOU).
      .in('verification_status', ['pending', 'under_review'])
      .select(GERANT_COLUMNS)
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(400).json({ error: 'Aucune demande de vérification en cours' });

    await dbAdmin.from('notifications').insert({
      id: randomUUID(),
      type: 'verification_rejected',
      room_title: null,
      room_id: null,
      client_name: null,
      client_email: null,
      client_phone: null,
      message: `Votre demande de vérification a été rejetée : ${parsedBody.data.rejection_reason}`,
      gerant_id: gerant.clerk_user_id,
    });
    void publishNotificationChanged('admin', 'gerant');

    res.json(data);
  } catch (err) {
    next(err);
  }
});

router.patch('/gerants/:id/payout-verification', requireAdminAuth, requirePermission('gerants'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = idParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return res.status(400).json({ error: 'Identifiant invalide' });
    }

    const parsedBody = payoutVerificationSchema.safeParse(req.body);
    if (!parsedBody.success) {
      return res.status(400).json({ error: 'Données invalides' });
    }

    const settings = await setPayoutVerification(
      parsedParams.data.id,
      parsedBody.data.verified,
    );

    await dbAdmin.from('notifications').insert({
      id: randomUUID(),
      type: parsedBody.data.verified ? 'payout_details_verified' : 'payout_details_required',
      room_title: null,
      room_id: null,
      client_name: null,
      client_email: null,
      client_phone: null,
      message: parsedBody.data.verified
        ? 'Vos coordonnées de reversement ont été vérifiées.'
        : 'Vos coordonnées de reversement doivent être vérifiées à nouveau.',
      gerant_id: settings.clerk_user_id,
    });
    void publishNotificationChanged('admin', 'gerant');

    res.json({
      verified: Boolean(settings.payout_verified_at),
      verified_at: settings.payout_verified_at,
    });
  } catch (err) {
    if (err instanceof PaymentServiceError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    next(err);
  }
});

router.patch('/drivers/:id/payout-verification', requireAdminAuth, requirePermission('drivers'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const driverId = String(req.params.id);
    if (!driverId) return res.status(400).json({ error: 'Identifiant invalide' });
    if (typeof req.body?.verified !== 'boolean') {
      return res.status(400).json({ error: 'verified doit etre un booleen' });
    }
    const settings = await setDriverPayoutVerification(driverId, req.body.verified);
    res.json({ verified: Boolean(settings.payout_verified_at), verified_at: settings.payout_verified_at });
  } catch (err) {
    if (err instanceof PaymentServiceError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    next(err);
  }
});

router.get('/verification/pending', requireAdminAuth, requirePermission('gerants'), async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const rows = await fetchAllRows<any>((from, to) =>
      dbAdmin
        .from('gerants')
        .select('id, email, nom, prenom, phone, market, signup_country, signup_country_name, verification_status, verification_submitted_at, property_maps_url, property_lat, property_lng')
        .in('verification_status', ['pending', 'under_review'])
        .order('verification_submitted_at', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to));

    // Même signal géographique que la liste des gérants, sans appel réseau.
    res.json(withSignupCountry(rows));
  } catch (err) {
    next(err);
  }
});

// ── Reservations (non-qualified gerants) ──

router.get('/reservations', requireAdminAuth, requirePermission('reservations'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = adminReservationsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Paramètres invalides' });
    }

    // Filtrage (qualification des gérants, statut, recherche) et pagination
    // délégués à la RPC admin_reservations en SQL (P1 #7) : plus de table
    // entière chargée puis filtrée en mémoire.
    const { data, error } = await dbAdmin.rpc('admin_reservations', {
      p_statut: parsed.data.statut ?? null,
      p_search: parsed.data.search ?? null,
      p_page: parsed.data.page,
      p_limit: parsed.data.limit,
    });
    if (error) throw error;

    res.json(data);
  } catch (err) {
    next(err);
  }
});

router.post('/reservations/:id/check-availability', requireAdminAuth, requirePermission('reservations'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = idParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return res.status(400).json({ error: 'Identifiant invalide' });
    }

    const { data: reservation, error: fetchError } = await dbAdmin
      .from('reservations')
      .select('*, rooms!inner(gerant_id, disponible)')
      .eq('id', parsedParams.data.id)
      .maybeSingle();
    if (fetchError) throw fetchError;
    if (!reservation) return res.status(404).json({ error: 'Réservation introuvable' });

    if (reservation.statut !== 'en_attente') {
      return res.status(400).json({ error: 'Cette réservation a déjà été traitée' });
    }

    if (!reservation.rooms?.disponible) {
      await dbAdmin
        .from('reservations')
        .update({ statut: 'annulee', responded_at: new Date().toISOString() })
        .eq('id', parsedParams.data.id);

      await dbAdmin.from('client_notifications').insert({
        id: randomUUID(),
        type: 'reservation_rejected',
        room_title: reservation.room_title,
        room_id: reservation.room_id,
        client_email: reservation.client_email,
        message: `Désolé, "${reservation.room_title}" n'est pas disponible.`,
      });
      void publishNotificationChanged('client');
      void sendClientNotificationEmail({
        to: reservation.client_email,
        subject: 'Votre réservation a été refusée',
        title: 'Votre réservation a été refusée',
        message: `Désolé, "${reservation.room_title}" n'est pas disponible.`,
      });

      return res.json({ statut: 'annulee', reason: 'chambre_non_disponible' });
    }

    let hasConflict = false;
    const { error: rpcError } = await dbAdmin.rpc('confirm_reservation_checked', {
      p_reservation_id: parsedParams.data.id,
    });
    if (rpcError) {
      const msg = rpcError.message || '';
      if (msg.includes('DATE_CONFLICT')) {
        hasConflict = true;
      } else if (msg.includes('RESERVATION_NOT_PENDING')) {
        return res.status(409).json({
          error: 'Cette réservation a déjà été traitée',
          code: 'RESERVATION_NOT_PENDING',
        });
      } else if (msg.includes('DATE_IN_PAST')) {
        return res.status(409).json({
          error: 'La date de début de cette réservation est passée',
          code: 'DATE_IN_PAST',
        });
      } else if (msg.includes('NOT_FOUND')) {
        return res.status(404).json({ error: 'Réservation introuvable' });
      } else {
        throw rpcError;
      }
    }

    const newStatut = hasConflict ? 'annulee' : 'confirmee';
    const notifType = hasConflict ? 'reservation_rejected' : 'reservation_confirmed';
    const notifMessage = hasConflict
      ? `Désolé, "${reservation.room_title}" est déjà réservée pour les dates souhaitées.`
      : `Votre réservation pour "${reservation.room_title}" a été confirmée.`;

    if (hasConflict) {
      await dbAdmin
        .from('reservations')
        .update({ statut: 'annulee', responded_at: new Date().toISOString() })
        .eq('id', parsedParams.data.id);
    }

    await dbAdmin.from('client_notifications').insert({
      id: randomUUID(),
      type: notifType,
      room_title: reservation.room_title,
      room_id: reservation.room_id,
      client_email: reservation.client_email,
      message: notifMessage,
    });
    void publishNotificationChanged('client');
    void sendClientNotificationEmail({
      to: reservation.client_email,
      subject: notifType === 'reservation_confirmed'
        ? 'Votre réservation est confirmée'
        : 'Votre réservation a été refusée',
      title: notifType === 'reservation_confirmed'
        ? 'Votre réservation est confirmée'
        : 'Votre réservation a été refusée',
      message: notifMessage,
    });

    res.json({ statut: newStatut, reason: hasConflict ? 'conflit_dates' : null });
  } catch (err) {
    next(err);
  }
});

// ── Remboursements à traiter ──

const adminRefundsQuerySchema = z
  .object({
    scope: z.enum(['attention', 'processing', 'all']).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  })
  .strict();

const adminRefundCreateSchema = z
  .object({
    paymentId: z.string().trim().min(1).max(200).optional(),
    reservationId: z.string().trim().min(1).max(200).optional(),
    missionId: z.string().trim().min(1).max(200).optional(),
    amount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
    reason: z.enum(['dispute', 'goodwill', 'other']),
    reasonDetails: z.string().trim().max(500).optional().nullable(),
  })
  .strict();

/**
 * Répond aux erreurs du domaine paiement avec leur `code` stable : le
 * back-office distingue « remboursement manuel requis » d'une panne réseau.
 */
function sendRefundError(res: Response, err: unknown): boolean {
  if (err instanceof PaymentServiceError) {
    res.status(err.status).json({ error: err.message, code: err.code, ...err.details });
    return true;
  }
  if (err instanceof PawapayConfigError) {
    res.status(503).json({ error: 'Paiement indisponible', code: err.code });
    return true;
  }
  if (err instanceof CinetpayConfigError) {
    res.status(503).json({ error: 'Paiement indisponible', code: err.code });
    return true;
  }
  if (err instanceof CinetpayApiError) {
    res.status(502).json({
      error: 'Le prestataire de paiement est momentanément indisponible.',
      code: 'CINETPAY_ERROR',
    });
    return true;
  }
  if (err instanceof PawapayApiError) {
    res.status(502).json({
      error: 'Le prestataire de paiement est momentanément indisponible.',
      code: 'PAWAPAY_ERROR',
    });
    return true;
  }
  return false;
}

router.get(
  '/refunds',
  requireAdminAuth,
  requirePermission('reservations'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = adminRefundsQuerySchema.safeParse(req.query);
      if (!parsed.success) return res.status(400).json({ error: 'Paramètres invalides' });

      const result = await listAdminRefunds(parsed.data);
      res.json({ ...result, total: result.items.length });
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  '/refunds',
  requireAdminAuth,
  requirePermission('reservations'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = adminRefundCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Données invalides' });
      }

      try {
        const outcome = await createAdminRefund(parsed.data, req.admin!.adminId);
        // 201 uniquement si une ligne de remboursement a été créée ; un
        // « déjà remboursé » ou un motif non payé reste un 200 informatif.
        res.status(outcome.requested ? 201 : 200).json({ outcome });
      } catch (err) {
        if (!sendRefundError(res, err)) throw err;
      }
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  '/refunds/:id/retry',
  requireAdminAuth,
  requirePermission('reservations'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsedParams = idParamsSchema.safeParse(req.params);
      if (!parsedParams.success) return res.status(400).json({ error: 'Identifiant invalide' });

      try {
        const outcome = await retryAdminRefund(
          parsedParams.data.id,
          req.admin!.adminId,
        );
        res.json({ outcome });
      } catch (err) {
        if (!sendRefundError(res, err)) throw err;
      }
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  '/refunds/:id/sync',
  requireAdminAuth,
  requirePermission('reservations'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsedParams = idParamsSchema.safeParse(req.params);
      if (!parsedParams.success) return res.status(400).json({ error: 'Identifiant invalide' });

      try {
        const refund = await syncAdminRefund(parsedParams.data.id);
        res.json({ refund });
      } catch (err) {
        if (!sendRefundError(res, err)) throw err;
      }
    } catch (err) {
      next(err);
    }
  },
);

// ── Reversements aux gérants ──

const adminPayoutsQuerySchema = z
  .object({
    scope: z
      .enum(['all', 'attention', 'failed', 'scheduled', 'processing', 'paid'])
      .optional(),
    market: z.string().trim().min(2).max(8).optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
  })
  .strict();

router.get(
  '/payouts',
  requireAdminAuth,
  requirePermission('gerants'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = adminPayoutsQuerySchema.safeParse(req.query);
      if (!parsed.success) return res.status(400).json({ error: 'Paramètres invalides' });

      const result = await listAdminPayouts(parsed.data);
      res.json({ items: result.items, counts: result.counts });
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  '/payouts/:id/retry',
  requireAdminAuth,
  requirePermission('gerants'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsedParams = idParamsSchema.safeParse(req.params);
      if (!parsedParams.success) return res.status(400).json({ error: 'Identifiant invalide' });

      const payout = await retryAdminPayout(parsedParams.data.id);
      void notifyGerantPayoutRetry({
        gerantId: payout.gerant_clerk_user_id,
        reference: payout.reference,
        amount: payout.net_amount,
        currency: payout.currency,
      });
      res.json({ payout });
    } catch (err) {
      if (err instanceof PaymentServiceError) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      next(err);
    }
  },
);

// ── Admin notifications (non-qualified gerants' rooms) ──

router.get('/notifications', requireAdminAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const gerants = await fetchAllRows<any>((from, to) =>
      dbAdmin
        .from('gerants')
        .select('clerk_user_id, is_verified, is_premium, premium_expires_at')
        .order('clerk_user_id', { ascending: true })
        .range(from, to));

    const nonQualifiedIds = gerants
      .filter((g) => !isQualifiedGerant(g))
      .map((g) => g.clerk_user_id);

    let reservationRows: any[] = [];
    if (nonQualifiedIds.length > 0) {
      const rooms = await fetchAllRows<any>((from, to) =>
        dbAdmin
          .from('rooms')
          .select('id')
          .in('gerant_id', nonQualifiedIds)
          .order('id', { ascending: true })
          .range(from, to));

      const roomIds = rooms.map((r) => r.id);
      if (roomIds.length > 0) {
        reservationRows = await fetchAllRows<any>((from, to) =>
          dbAdmin
            .from('notifications')
            .select(NOTIFICATION_COLUMNS)
            .in('room_id', roomIds)
            .in('type', ['reservation', 'reservation_cancelled'])
            .order('date', { ascending: false })
            .order('id', { ascending: true })
            .range(from, to));
      }
    }

    const reservations = (reservationRows || []).filter(
      (n) => n.type === 'reservation' || n.type === 'reservation_cancelled');

    const notifications = reservations
      .map((n) => ({
        id: n.id,
        type: n.type,
        room_title: n.room_title,
        room_id: n.room_id,
        client_name: n.client_name,
        client_email: n.client_email,
        client_phone: n.client_phone,
        message: n.message,
        reservation_id: n.reservation_id,
        read: n.read,
        date: n.date,
      }))
      .sort((a, b) => {
        const dateA = String(a.date ?? '');
        const dateB = String(b.date ?? '');
        if (dateA !== dateB) return dateA < dateB ? 1 : -1;
        const idA = String(a.id ?? '');
        const idB = String(b.id ?? '');
        return idA < idB ? -1 : idA > idB ? 1 : 0;
      });

    res.json({
      notifications,
      unread_count: notifications.filter((n) => !n.read).length,
    });
  } catch (err) {
    next(err);
  }
});

router.patch('/notifications/:id/read', requireAdminAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = idParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return res.status(400).json({ error: 'Identifiant invalide' });
    }

    const { data, error } = await dbAdmin
      .from('notifications')
      .update({ read: true })
      .eq('id', parsedParams.data.id)
      .select(NOTIFICATION_COLUMNS)
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Notification introuvable' });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

// ── Promo Group ──

router.patch('/rooms/:id/promo-group', requireAdminAuth, requirePermission('promotions'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedParams = idParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return res.status(400).json({ error: 'Identifiant invalide' });
    }

    const parsedBody = promoGroupSchema.safeParse(req.body);
    if (!parsedBody.success) {
      return res.status(400).json({ error: 'Données invalides', details: parsedBody.error.flatten() });
    }

    const { data: room, error: fetchError } = await dbAdmin
      .from('rooms')
      .select('id')
      .eq('id', parsedParams.data.id)
      .maybeSingle();
    if (fetchError) throw fetchError;
    if (!room) return res.status(404).json({ error: 'Chambre introuvable' });

    const { data, error } = await dbAdmin
      .from('rooms')
      .update({
        promo_group: parsedBody.data.promo_group,
        promo_start: parsedBody.data.promo_start || null,
        promo_end: parsedBody.data.promo_end || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', parsedParams.data.id)
      .select(ROOM_COLUMNS)
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Chambre introuvable' });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

// Routes pour la gestion des chauffeurs
router.use('/drivers', adminDriversRoutes);
router.use('/location', locationAdminRouter);
router.use('/uploads', uploadRouter);
router.use('/categories', categoriesAdminRouter);
router.use('/banners', bannersAdminRouter);
router.use('/events', eventsAdminRouter);
router.use('/tourism', tourismAdminRouter);
router.use('/escapades', escapadesAdminRouter);
router.use('/promotions', requireAdminAuth, promotionsAdminRouter);
router.use('/payment-providers', requireAdminAuth, requireSuperadmin, adminPaymentProvidersRouter);
router.use('/distance-provider', requireAdminAuth, requireSuperadmin, adminDistanceProviderRouter);

export default router;
