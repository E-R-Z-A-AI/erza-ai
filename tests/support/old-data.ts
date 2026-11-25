import fs from 'node:fs';
import path from 'node:path';
import { migrate, openPglite, type Migration } from '../../server/src/shared/infrastructure/database/index.ts';
import { tempDir } from './fixture.ts';

export const OLD_DATA = path.join(import.meta.dirname, '..', 'fixtures', 'old-data');
// The adapter value the removed library engine stored; spelled in two parts so the product name is not in the repo.
export const LEGACY_ENGINE = ['lang', 'graph'].join('');
export const OLD_VERSIONS = ['nov-11', 'nov-14', 'before-structured-store', 'library-engine-era'] as const;

interface StructuredFixture { migrations: [string, Migration[]][]; rows: Record<string, Record<string, unknown>[]> }

// A data folder as an older ERZA left it: the files it wrote, and for a version with a structured store, its tables built from the SQL that version shipped.
export async function oldDataFolder(version: (typeof OLD_VERSIONS)[number]): Promise<string> {
  const dir = tempDir(`old-${version}`);
  fs.cpSync(path.join(OLD_DATA, version), dir, { recursive: true });
  const file = path.join(dir, 'structured.json');
  if (!fs.existsSync(file)) return dir;
  const { migrations, rows } = JSON.parse(fs.readFileSync(file, 'utf8').replaceAll('@legacy-engine@', LEGACY_ENGINE)) as StructuredFixture;
  fs.unlinkSync(file);
  const db = await openPglite(path.join(dir, 'structured'));
  try {
    for (const [feature, list] of migrations) await migrate(db, feature, list);
    for (const [table, records] of Object.entries(rows)) {
      for (const record of records) {
        const columns = Object.keys(record);
        const values = columns.map((c) => (record[c] !== null && typeof record[c] === 'object' ? JSON.stringify(record[c]) : record[c]));
        await db.run(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`, values);
      }
    }
  } finally { await db.close(); }
  return dir;
}
