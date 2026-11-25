import fs from 'node:fs';
import path from 'node:path';
import { PGlite, type Transaction } from '@electric-sql/pglite';
import { takeLock } from './lock.ts';
import type { Database } from './types.ts';

export interface EmbeddedDatabase extends Database {
  // A consistent copy of the whole data folder, gzip-compressed, taken by the one process that holds it open.
  dump(): Promise<Blob>;
}

// The engine runs inside this process and a statement settles without waiting on I/O, so a run of statements would otherwise hold the event loop until it parks.
const yieldLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

function wrap(client: PGlite | Transaction, close: () => Promise<void>): Database {
  return {
    provider: 'pglite',
    query: async <T>(sql: string, params: readonly unknown[] = []) => { await yieldLoop(); return (await client.query<T>(sql, [...params])).rows; },
    run: async (sql, params = []) => { await yieldLoop(); return { changes: (await client.query(sql, [...params])).affectedRows ?? 0 }; },
    exec: async (sql) => { await yieldLoop(); await client.exec(sql); },
    transaction: (work) => (client instanceof PGlite ? client.transaction((tx) => work(wrap(tx, async () => {}))) : work(wrap(client, async () => {}))),
    close,
  };
}

// from: a dump to start the folder from; the folder must not exist yet.
export async function openPglite(dir: string, from?: Blob): Promise<EmbeddedDatabase> {
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const release = takeLock(`${dir}.lock`);
  try {
    if (from && fs.existsSync(dir) && fs.readdirSync(dir).length) throw new Error(`${dir} already holds a database; restore into an empty folder.`);
    const client = from ? await PGlite.create(dir, { loadDataDir: from }) : await PGlite.create(dir);
    return { ...wrap(client, async () => { try { await client.close(); } finally { release(); } }), dump: () => client.dumpDataDir('gzip') };
  } catch (e) { release(); throw e; }
}
