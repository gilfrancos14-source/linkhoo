import { PgDataClient, type PgQueryBuilder, type PgResult } from '../db/postgrest';
import { localStorage } from '../db/storage';

/**
 * Point d'acc�s unique aux donn�es pour tout le backend (PostgreSQL auto-h�berg�).
 *
 * Le backend g�re l'autorisation via Clerk : il n'y a pas de RLS � contourner,
 * les deux exports partagent donc la m�me connexion propri�taire.
 */
function createPostgresClient() {
  const client = new PgDataClient();
  // `storage.from(...)` est appel� tel quel par les routes d'upload.
  return Object.assign(client, { storage: localStorage });
}

/**
 * Surface r�ellement consomm�e par le backend.
 */
export interface DataClient {
  from(table: string): PgQueryBuilder;
  rpc(name: string, args?: Record<string, unknown>): PromiseLike<PgResult<any>>;
  storage: typeof localStorage;
  channel?: (name: string) => unknown;
}

const pgClient = createPostgresClient();

export const dbPublic: DataClient = pgClient as unknown as DataClient;
export const dbAdmin: DataClient = pgClient as unknown as DataClient;
