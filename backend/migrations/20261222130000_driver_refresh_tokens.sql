-- Refresh tokens chauffeur (sessions longues, rotation/revocation)
CREATE TABLE IF NOT EXISTS public.driver_refresh_tokens (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  driver_id TEXT NOT NULL REFERENCES public.drivers(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  replaced_by_token_id TEXT REFERENCES public.driver_refresh_tokens(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_driver_refresh_tokens_driver_id
  ON public.driver_refresh_tokens (driver_id);

CREATE INDEX IF NOT EXISTS idx_driver_refresh_tokens_expires_at
  ON public.driver_refresh_tokens (expires_at);
