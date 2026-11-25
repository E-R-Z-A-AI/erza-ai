import { createHash } from 'node:crypto';
import type { Database, Migration } from './types.ts';

const hashOf = (up: string) => createHash('sha256').update(up).digest('hex');

// One schema path: each feature's migrations, in order, once each. No create-all and no alter at startup.
export async function migrate(db: Database, feature: string, migrations: readonly Migration[]): Promise<{ applied: string[] }> {
  const ids = migrations.map((m) => m.id);
  if (new Set(ids).size !== ids.length) throw new Error(`${feature} lists a migration id twice.`);
  return db.transaction(async (tx) => {
    // Held until commit, so two processes or two callers migrate one after the other; PGlite has one connection and needs none.
    if (tx.provider === 'postgres') await tx.query("SELECT pg_advisory_xact_lock(hashtext('erza-migrate'))");
    await tx.exec('CREATE TABLE IF NOT EXISTS erza_migrations (feature TEXT NOT NULL, id TEXT NOT NULL, hash TEXT NOT NULL, applied_at TEXT NOT NULL, PRIMARY KEY (feature, id))');
    const done = new Map((await tx.query<{ id: string; hash: string }>('SELECT id, hash FROM erza_migrations WHERE feature = $1', [feature])).map((r) => [r.id, r.hash]));
    const applied: string[] = [];
    for (const m of migrations) {
      const hash = hashOf(m.up);
      const held = done.get(m.id);
      if (held === hash) continue;
      if (held) throw new Error(`Migration ${m.id} of ${feature} was changed after it was applied. Released migrations are frozen; add a new one instead.`);
      await tx.exec(m.up);
      await tx.run('INSERT INTO erza_migrations (feature, id, hash, applied_at) VALUES ($1, $2, $3, $4)', [feature, m.id, hash, new Date().toISOString()]);
      applied.push(m.id);
    }
    return { applied };
  });
}
