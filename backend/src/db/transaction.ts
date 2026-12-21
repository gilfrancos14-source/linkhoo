import type { Pool, PoolClient } from 'pg';

type TxPool = Pick<Pool, 'connect'> | { connect: () => Promise<PoolClient> };

export async function withTransaction<T>(pool: TxPool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
