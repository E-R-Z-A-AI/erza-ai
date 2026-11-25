import postgres from 'postgres';
import type { Config } from '../../shared/config.ts';
import type { Credentials } from './store.ts';

export interface DbResult { rows: Record<string, unknown>[]; count: number; truncated: boolean }

export const IDENT = /^[a-z][a-z0-9_]{0,31}$/;
export const SCALAR = (v: unknown) => v === null || ['string', 'number', 'boolean'].includes(typeof v);

const plain = (v: unknown): unknown => (typeof v === 'bigint' ? v.toString() : v instanceof Date ? v.toISOString() : Buffer.isBuffer(v) ? v.toString('base64') : v);
export const rowOf = (r: Record<string, unknown>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, plain(v)]));

function open(c: Config, settings: Record<string, string>, creds: Credentials) {
  if (!creds.username || creds.password === undefined) throw new Error('The database login is not in the vault. Open Apps and connect it again.');
  return postgres({
    host: settings.host!, port: Number(settings.port), database: settings.database!, username: creds.username, password: creds.password,
    ssl: settings.ssl === 'require' ? 'require' : false, max: 1, idle_timeout: 1, connect_timeout: Math.max(1, Math.ceil(c.connectionTimeoutMs / 1000)),
    connection: { statement_timeout: c.connectionTimeoutMs }, onnotice: () => {},
  });
}

// Parameters travel in the wire protocol, never in the SQL text; a read runs in a READ ONLY transaction so the server itself refuses writes, whatever the SQL says.
export async function runSql(c: Config, settings: Record<string, string>, creds: Credentials, sqlText: string, params: unknown[], write: boolean): Promise<DbResult> {
  if (!params.every(SCALAR)) throw new Error('Query parameters must be text, numbers, true/false or null.');
  const sql = open(c, settings, creds);
  const cap = c.connectionDbMaxRows;
  try {
    return await sql.begin(write ? 'read write' : 'read only', async (tx) => {
      const q = tx.unsafe(sqlText, params as never[], { simple: false } as never);
      if (write) { const res = await q; return { rows: [...res].slice(0, cap).map(rowOf), count: res.count, truncated: res.length > cap }; }
      const rows: Record<string, unknown>[] = [];
      for await (const batch of q.cursor(cap + 1)) { rows.push(...(batch as Record<string, unknown>[])); break; }
      return { rows: rows.slice(0, cap).map(rowOf), count: Math.min(rows.length, cap), truncated: rows.length > cap };
    });
  } finally { await sql.end({ timeout: 1 }); }
}

// New rows past a cursor column value; each row gets row_id (its cursor value as text) for the poller.
export async function watchRows(c: Config, settings: Record<string, string>, creds: Credentials, watch: { table: string; column: string }, cursor: string | undefined): Promise<DbResult> {
  const table = settings[watch.table] ?? '';
  const column = settings[watch.column] ?? '';
  if (!IDENT.test(table) || !IDENT.test(column)) throw new Error('This connection names no table and column to watch (lowercase letters, digits and _).');
  const res = await runSql(c, settings, creds, `select * from "${table}" ${cursor === undefined ? '' : `where "${column}" > $1 `}order by "${column}" desc limit ${c.connectionDbMaxRows}`, cursor === undefined ? [] : [cursor], false);
  return { ...res, rows: res.rows.map((r) => ({ row_id: String(r[column]), ...r })) };
}
