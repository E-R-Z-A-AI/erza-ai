import postgres from 'postgres';
import type { Database } from './types.ts';

type Sql = postgres.Sql | postgres.TransactionSql;

function wrap(sql: Sql, close: () => Promise<void>): Database {
  return {
    provider: 'postgres',
    query: async <T>(text: string, params: readonly unknown[] = []) => [...await sql.unsafe(text, params as postgres.ParameterOrJSON<never>[])] as T[],
    run: async (text, params = []) => ({ changes: (await sql.unsafe(text, params as postgres.ParameterOrJSON<never>[])).count }),
    exec: async (text) => { await sql.unsafe(text); },
    transaction: (work) => ('begin' in sql ? sql.begin((tx) => work(wrap(tx, async () => {}))) as Promise<never> : work(wrap(sql, async () => {}))),
    close,
  };
}

export async function openPostgres(url: string, maxConnections: number): Promise<Database> {
  const sql = postgres(url, { max: maxConnections, onnotice: () => {} });
  await sql`SELECT 1`;
  return wrap(sql, async () => { await sql.end({ timeout: 5 }); });
}
