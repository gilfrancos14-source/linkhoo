import { afterEach, describe, expect, it, vi } from 'vitest';

describe('config/db - pilote PostgreSQL', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  async function importDbConfig() {
    vi.resetModules();
    return import('./db');
  }

  it('expose la m�me surface de donn�es : from, rpc et storage', async () => {
    const module = await importDbConfig();
    expect(typeof module.dbAdmin.from).toBe('function');
    expect(typeof module.dbAdmin.rpc).toBe('function');
    expect(typeof module.dbAdmin.storage.from).toBe('function');
  });

  it('expose deux exports pointant sur la m�me connexion', async () => {
    const module = await importDbConfig();
    expect(module.dbPublic).toBeDefined();
    expect(module.dbAdmin).toBeDefined();
    expect(module.dbPublic).toBe(module.dbAdmin);
  });

  it("n'autorise que les buckets connus", async () => {
    const module = await importDbConfig();
    expect(() => module.dbAdmin.storage.from('images')).not.toThrow();
    expect(() => module.dbAdmin.storage.from('verification-docs')).not.toThrow();
    expect(() => module.dbAdmin.storage.from('inconnu')).toThrow();
  });
});
