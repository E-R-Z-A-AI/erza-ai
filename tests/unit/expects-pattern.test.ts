import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { badFilePattern, checkExpects } from '../../server/src/features/workflows/engine/expects.ts';
import { tempDir } from '../support/fixture.ts';

describe('file expectations', () => {
  it('refuses a leading ** and credential file patterns', () => {
    expect(badFilePattern('**/*.md')).toMatch(/\*\*/);
    expect(badFilePattern('.env')).toMatch(/credentials/);
    expect(badFilePattern('config/.env.*')).toMatch(/credentials/);
    expect(badFilePattern('docs/*.md')).toBeNull();
  });

  it('skips node_modules and .git, and stops after the scan cap', () => {
    const root = tempDir('expects-walk');
    for (const dir of ['node_modules/x', '.git', 'out']) fs.mkdirSync(path.join(root, dir), { recursive: true });
    fs.writeFileSync(path.join(root, 'node_modules/x/a.md'), 'x');
    fs.writeFileSync(path.join(root, 'out/a.md'), 'x');
    const ctx = (files: string[], scan = 100) => checkExpects({ files }, { root, since: 0, values: {}, scan }).map((c) => c.ok);
    expect(ctx(['out/*.md'])).toEqual([true]);
    expect(ctx(['node_modules/*/*.md'])).toEqual([false]);
    expect(ctx(['out/*.md'], 1)).toEqual([false]);
  });

  it('does not reveal a credential file by existence', () => {
    const root = tempDir('expects-env');
    fs.writeFileSync(path.join(root, '.env'), 'KEY=1');
    expect(checkExpects({ files: ['.env'] }, { root, since: 0, values: {}, scan: 100 })[0]?.ok).toBe(false);
  });
});
