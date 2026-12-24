import { Router, Request, Response, NextFunction } from 'express';
import { createClerkClient } from '@clerk/backend';
import { dbAdmin } from '../config/db';
import { clientCreateSchema, clientUpdateSchema } from '../validations/client';
import { requireProfile } from '../middleware/requireProfile';
import { requireClerkAuth } from '../middleware/clerkAuth';
import { CLIENT_COLUMNS } from '../utils/selects';

const router = Router();
/** Surface client : `/api/client/profile` (l'acteur est déjà résolu par la surface). */
export const clientRouter = Router();

async function resolveClerkEmail(userId: string): Promise<string> {
  const clerk = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY! });
  const user = await clerk.users.getUser(userId);
  const email = user.primaryEmailAddress?.emailAddress || user.emailAddresses?.[0]?.emailAddress || '';
  if (!email) {
    throw Object.assign(new Error('Adresse email manquante sur le compte Clerk'), { status: 400 });
  }
  return email.toLowerCase();
}

const getProfile = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const authUserId = req.auth?.userId;
    console.log('[getProfile] AuthUserId:', authUserId);
    
    if (!authUserId) {
      return res.status(401).json({ error: 'Non autorisé' });
    }

    const { data, error } = await dbAdmin
      .from('clients')
      .select(CLIENT_COLUMNS)
      .eq('clerk_user_id', authUserId)
      .maybeSingle();
    
    console.log('[getProfile] Query result:', { data, error });
    
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Profil client introuvable' });
    res.json(data);
  } catch (err) {
    console.error('[getProfile] Error:', err);
    next(err);
  }
};

router.get('/me', requireProfile('client'), getProfile);
clientRouter.get('/', requireClerkAuth, getProfile);

const updateProfile = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const authUserId = req.auth?.userId;
    if (!authUserId) {
      return res.status(401).json({ error: 'Non autorisé' });
    }

    const parsed = clientUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Données invalides', details: parsed.error.flatten() });
    }
    if (Object.keys(parsed.data).length === 0) {
      return res.status(400).json({ error: 'Aucune donnée à modifier' });
    }

    const { data: existing } = await dbAdmin
      .from('clients')
      .select('id')
      .eq('clerk_user_id', authUserId)
      .maybeSingle();
    if (!existing) return res.status(404).json({ error: 'Profil client introuvable' });

    const { data, error } = await dbAdmin
      .from('clients')
      .update({ ...parsed.data, updated_at: new Date().toISOString() })
      .eq('clerk_user_id', authUserId)
      .select(CLIENT_COLUMNS)
      .maybeSingle();
    if (error) throw error;
    res.json(data);
  } catch (err) {
    next(err);
  }
};

router.patch('/me', requireProfile('client'), updateProfile);
clientRouter.patch('/', updateProfile);

const registerClientHandler = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedBody = clientCreateSchema.safeParse(req.body);
    if (!parsedBody.success) {
      return res.status(400).json({ error: 'Données invalides', details: parsedBody.error.flatten() });
    }

    const authUserId = req.auth?.userId;
    if (!authUserId) {
      return res.status(401).json({ error: 'Non autorisé' });
    }
    if (parsedBody.data.clerk_user_id !== authUserId) {
      return res.status(403).json({ error: 'Vous ne pouvez créer que votre propre profil' });
    }

    const { data: existingGerant } = await dbAdmin
      .from('gerants')
      .select('id')
      .eq('clerk_user_id', authUserId)
      .maybeSingle();
    if (existingGerant) {
      return res.status(409).json({ error: 'Compte déjà enregistré comme gerant', role: 'gerant' });
    }

    const { data: existing } = await dbAdmin
      .from('clients')
      .select('id')
      .eq('clerk_user_id', parsedBody.data.clerk_user_id)
      .maybeSingle();
    if (existing) {
      return res.status(409).json({ error: 'Profil client déjà existant', role: 'client' });
    }

    const email = await resolveClerkEmail(authUserId);

    const { data: existingByEmail } = await dbAdmin
      .from('clients')
      .select('id, clerk_user_id')
      .eq('email', email)
      .maybeSingle();
    if (existingByEmail && existingByEmail.clerk_user_id !== authUserId) {
      return res.status(409).json({ error: 'Cet email est déjà associé à un autre compte' });
    }

    const { data, error } = await dbAdmin
      .from('clients')
      .insert({
        clerk_user_id: parsedBody.data.clerk_user_id,
        email,
        nom: parsedBody.data.nom,
        prenom: parsedBody.data.prenom,
        telephone: parsedBody.data.telephone,
        market: parsedBody.data.market,
      })
      .select(CLIENT_COLUMNS)
      .single();
    if (error) throw error;
    res.status(201).json(data);
  } catch (err: any) {
    if (err?.status) {
      return res.status(err.status).json({ error: err.message });
    }
    next(err);
  }
};
router.post('/', registerClientHandler);
export const registerRouter = Router();
registerRouter.post('/', registerClientHandler);

export default router;
