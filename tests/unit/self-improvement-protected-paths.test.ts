import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { matchesGlob, PROTECTED_PATHS, touchesProtected } from '../../server/src/features/workflows/permissions/protected-paths.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const walk = (dir: string): string[] => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
const files = [...walk('server/src'), ...walk('contracts')];

describe('protected paths', () => {
  it('every glob matches at least one existing file', () => {
    for (const g of PROTECTED_PATHS) expect(files.some((f) => matchesGlob(g, f)), g).toBe(true);
  });

  it('names the offenders of a change that touches a protected area, and nothing for one that does not', () => {
    const touched = ['server/src/features/access/authoriser.ts', 'server/src/features/workflows/engine/policy-gate.ts', 'server/src/features/workflows/permissions/guard.ts', 'server/src/shared/vault.ts', 'contracts/access.ts', 'server/src/features/executor/code-step.ts', 'server/src/shared/net-guard/index.ts', 'server/src/features/personas/store.ts', 'server/src/features/personas/directory.ts'];
    expect(touchesProtected([...touched, 'web/src/app/App.tsx', 'server/src/features/board/service.ts'])).toEqual(touched);
    expect(touchesProtected(['web/src/app/App.tsx', 'server/src/features/workflows/store.ts', 'docs/configuration.md'])).toEqual([]);
    expect(touchesProtected([['server', 'src', 'features', 'audit', 'log.ts'].join(String.fromCharCode(92))])).toHaveLength(1);
  });

  it('no file under a protected path imports from the self-improvement feature', () => {
    for (const f of files.filter((x) => touchesProtected([x]).length)) expect(fs.readFileSync(path.join(ROOT, f), 'utf8'), f).not.toMatch(/features\/improvement\//);
  });
});
