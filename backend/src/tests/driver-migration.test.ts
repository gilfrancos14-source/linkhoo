import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadMigrations } from '../db/migrationRunner';
import { staticIssues } from '../db/migrationRules';

const MIGRATION_FILENAME = '20261224130000_driver_suspension_and_document_uniqueness.sql';

describe('migration suspension + unicité des documents chauffeur', () => {
  it('respecte les règles statiques de sûreté', async () => {
    const migrations = await loadMigrations(path.resolve(process.cwd(), 'migrations'));
    const migration = migrations.find((file) => file.filename === MIGRATION_FILENAME);
    expect(migration).toBeDefined();
    expect(staticIssues([migration!])).toEqual([]);
  });

  it('ajoute la colonne gardée, dédoublonne et pose l index unique', async () => {
    const migrations = await loadMigrations(path.resolve(process.cwd(), 'migrations'));
    const sql = migrations.find((file) => file.filename === MIGRATION_FILENAME)!.sql;
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS suspension_source TEXT/);
    expect(sql).toMatch(/ROW_NUMBER\(\) OVER/);
    expect(sql).toMatch(/PARTITION BY driver_id, type/);
    expect(sql).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS uq_driver_verification_documents_driver_type/);
    expect(sql).toMatch(/ON driver_verification_documents \(driver_id, type\)/);
    expect(sql).toMatch(/suspension_source = 'admin'/);
  });
});
