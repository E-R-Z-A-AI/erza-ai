import { createConnection, type Connection } from 'mysql2/promise';
import type { Config } from '../../shared/config.ts';
import { IDENT, rowOf, SCALAR, type DbResult } from './database.ts';
import type { Credentials } from './store.ts';

async function open(c: Config, settings: Record<string, string>, creds: Credentials): Promise<Connection> {
  if (!creds.username || creds.password === undefined) throw new Error('The database login is not in the vault. Open Apps and connect it again.');
  return createConnection({
    host: settings.host!, port: Number(settings.port), database: settings.database!, user: creds.username, password: creds.password,
    ...(settings.ssl === 'require' ? { ssl: {} } : {}), connectTimeout: c.connectionTimeoutMs, multipleStatements: false,
    supportBigNumbers: true, bigNumberStrings: true, dateStrings: true,
  });
}

// The statement is prepared on the server with bound parameters (execute), so values never become SQL text and a second statement is refused. A read runs in START TRANSACTION READ ONLY; the row cap is the session's sql_select_limit and the time limit is max_execution_time plus a client-side timer.
export async function runSql(c: Config, settings: Record<string, string>, creds: Credentials, sqlText: string, params: unknown[], write: boolean): Promise<DbResult> {
  if (!params.every(SCALAR)) throw new Error('Query parameters must be text, numbers, true/false or null.');
  const conn = await open(c, settings, creds);
  const cap = c.connectionDbMaxRows;
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; conn.destroy(); }, c.connectionTimeoutMs);
  try {
    if (!write) {
      await conn.query(`SET SESSION sql_select_limit = ${cap + 1}, SESSION max_execution_time = ${c.connectionTimeoutMs}`);
      await conn.query('START TRANSACTION READ ONLY');
    } else await conn.query('START TRANSACTION');
    try {
      const [res] = await conn.execute(sqlText, params as never[]);
      if (write) await conn.query('COMMIT'); else await conn.query('ROLLBACK');
      if (Array.isArray(res)) {
        const rows = res as Record<string, unknown>[];
        return { rows: rows.slice(0, cap).map(rowOf), count: Math.min(rows.length, cap), truncated: rows.length > cap };
      }
      return { rows: [], count: (res as { affectedRows?: number }).affectedRows ?? 0, truncated: false };
    } catch (e) { await conn.query('ROLLBACK').catch(() => {}); throw e; }
  } catch (e) {
    throw new Error(timedOut ? `The statement did not finish within ${c.connectionTimeoutMs} ms.` : e instanceof Error ? e.message : String(e));
  } finally { clearTimeout(timer); conn.destroy(); }
}

export async function watchRows(c: Config, settings: Record<string, string>, creds: Credentials, watch: { table: string; column: string }, cursor: string | undefined): Promise<DbResult> {
  const table = settings[watch.table] ?? '';
  const column = settings[watch.column] ?? '';
  if (!IDENT.test(table) || !IDENT.test(column)) throw new Error('This connection names no table and column to watch (lowercase letters, digits and _).');
  const res = await runSql(c, settings, creds, `select * from \`${table}\` ${cursor === undefined ? '' : `where \`${column}\` > ? `}order by \`${column}\` desc limit ${c.connectionDbMaxRows}`, cursor === undefined ? [] : [cursor], false);
  return { ...res, rows: res.rows.map((r) => ({ row_id: String(r[column]), ...r })) };
}
