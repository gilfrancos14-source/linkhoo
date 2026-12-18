import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { MigrationClient } from './migrationRunner';

/**
 * Applique le préambule de compatibilité (`migrations/bootstrap.sql`) avant les
 * migrations : schéma `storage`, table `storage.buckets`, rôles la base et
 * extension `uuid-ossp`. Idempotent.
 */
export async function applyBootstrap(
  client: MigrationClient,
  bootstrapFile: string = path.resolve(__dirname, '../../migrations/bootstrap.sql'),
): Promise<void> {
  const sql = await readFile(bootstrapFile, 'utf8');
  await client.query(sql);
}
