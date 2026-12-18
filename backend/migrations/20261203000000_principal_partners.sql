-- Gérant principal et contacts partenaires.
--
-- Le gérant principal publie des appartements pour le compte de partenaires.
-- Un partenaire n'est PAS un compte utilisateur : c'est un simple contact
-- (nom + numéro privé) rattaché au gérant principal qui l'a enregistré.
--
-- L'appartement reste la propriété du gérant principal (`rooms.gerant_id`).
-- Ainsi les réservations, la messagerie et les notifications existantes
-- fonctionnent sans changement, et le nom affiché publiquement reste celui du
-- gérant principal. Seul le contact ajouté est privé.

ALTER TABLE public.gerants
  ADD COLUMN IF NOT EXISTS is_principal BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN public.gerants.is_principal IS
  'Gérant principal : peut publier sur tous les marchés et enregistrer des contacts partenaires dont le numéro reste privé.';

CREATE TABLE IF NOT EXISTS public.partners (
  id UUID PRIMARY KEY,
  manager_id TEXT NOT NULL REFERENCES public.gerants(clerk_user_id) ON DELETE CASCADE,
  nom TEXT NOT NULL,
  prenom TEXT,
  -- Numéro du partenaire : INFO PRIVÉE. Ne jamais l'ajouter à ROOM_COLUMNS,
  -- GERANT_COLUMNS ni à aucune réponse publique.
  phone TEXT NOT NULL,
  email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_partners_manager ON public.partners(manager_id);

ALTER TABLE public.rooms
  ADD COLUMN IF NOT EXISTS partner_id UUID REFERENCES public.partners(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.rooms.partner_id IS
  'Contact partenaire propriétaire réel du logement ; information privée, jamais exposée sur les routes publiques.';

CREATE INDEX IF NOT EXISTS idx_rooms_partner ON public.rooms(partner_id);
