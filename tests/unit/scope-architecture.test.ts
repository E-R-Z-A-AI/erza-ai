import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../../server/src');

// Frozen 2026-11-20 (spec 41 D15): new code takes a Scope argument instead of importing PERSONAL_SCOPE.
const FROZEN = new Set([
  'app.ts',
  'features/access/index.ts',
  'features/access/local.ts',
  'features/access/routes.ts',
  'features/access/secret-vault.ts',
  'features/approval-channels/telegram-link.ts',
  'features/background/service.ts',
  'features/board/exchange-port.ts',
  'features/board/items.ts',
  'features/board/kit-routes.ts',
  'features/board/legacy.ts',
  'features/board/reader.ts',
  'features/board/review-routes.ts',
  'features/board/routes.ts',
  'features/board/service.ts',
  'features/board/start.ts',
  'features/connections/store.ts',
  'features/export/wiring.ts',
  'features/improvement/service.ts',
  'features/mcp/connections.ts',
  'features/sample/service.ts',
  'features/workflows/draft/routes.ts',
  'features/workflows/engine/routes.ts',
  'features/workflows/resume-hook.ts',
  'features/workflows/routes.ts',
  'features/workflows/team-routes.ts',
  'features/workflows/tool-routes.ts',
  'features/workflows/triggers/subscribers.ts',
  'features/workflows/webhook.ts',
]);

const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));
const rel = (f: string) => path.relative(ROOT, f).split(path.sep).join('/');

describe('scope architecture', () => {
  it('lets no new file use PERSONAL_SCOPE', () => {
    const users = walk(ROOT).filter((f) => fs.readFileSync(f, 'utf8').includes('PERSONAL_SCOPE')).map(rel);
    expect(users.filter((f) => !FROZEN.has(f))).toEqual([]);
  });
  it('keeps levels.ts and reach.ts free of other features', () => {
    for (const f of ['features/access/levels.ts', 'features/projects/reach.ts']) {
      const specs = [...fs.readFileSync(path.join(ROOT, f), 'utf8').matchAll(/from '(\.[^']+)'/g)].map((m) => m[1]);
      expect(specs.filter((s) => s.includes('../') && !s.includes('contracts/') && !s.startsWith('./')), f).toEqual([]);
    }
  });
});
