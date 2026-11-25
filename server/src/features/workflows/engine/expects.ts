import fs from 'node:fs';
import path from 'node:path';
import type { StepExpects } from '../../../../../contracts/workflows.ts';
import { isSensitive } from '../../artifacts/index.ts';
import { resolveInside } from '../../../shared/paths.ts';

export interface ExpectCheck { what: string; ok: boolean; why: string }
export interface ExpectsContext { root: string | null; since: number; values: Record<string, unknown>; scan: number }

const isGlob = (p: string) => /[*?[\]{}]/.test(p);
const empty = (v: unknown) => v == null || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length);

const SKIPPED = new Set(['node_modules', '.git']);

// Counts every entry it looks at toward `scan`, so a huge tree cannot stall a step.
function candidates(root: string, pattern: string, scan: number): string[] {
  if (!isGlob(pattern)) return [pattern];
  const found: string[] = [];
  let seen = 0;
  const walk = (rel: string): void => {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (++seen > scan) return;
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!SKIPPED.has(e.name)) walk(child); } else if (path.matchesGlob(child, pattern)) found.push(child);
      if (seen > scan) return;
    }
  };
  walk('');
  return found;
}

export function badFilePattern(pattern: string): string | null {
  const segs = pattern.split(/[\/]/);
  if (segs[0] === '**') return 'starts with **, which would search the whole project; name a folder first.';
  return segs.some((seg) => isSensitive(seg) || isSensitive(seg.split(/[*?[{]/)[0] ?? '')) ? 'names a file that holds credentials, which a step cannot check for.' : null;
}

function fileCheck(pattern: string, fresh: boolean, c: ExpectsContext): ExpectCheck {
  const miss = (why: string): ExpectCheck => ({ what: pattern, ok: false, why });
  if (!c.root) return miss(`The step finished but ${pattern} cannot be checked: the run has no project to look in.`);
  const bad = badFilePattern(pattern);
  if (bad) return miss(`${pattern} cannot be checked: it ${bad}`);
  let stale = false;
  for (const rel of candidates(c.root, pattern, c.scan)) {
    if (isSensitive(rel)) continue;
    try {
      const st = fs.statSync(resolveInside(c.root, rel));
      if (!st.isFile() || st.size === 0) continue;
      if (fresh && st.mtimeMs < c.since) { stale = true; continue; }
      return { what: pattern, ok: true, why: '' };
    } catch { /* not there, or outside the project */ }
  }
  return miss(stale ? `The step finished but ${pattern} was not changed by it.` : `The step finished but ${pattern} was not written.`);
}

export function checkExpects(expects: StepExpects, c: ExpectsContext): ExpectCheck[] {
  return [
    ...(expects.files ?? []).map((f) => fileCheck(f, expects.fresh === true, c)),
    ...(expects.state ?? []).map((k): ExpectCheck => {
      const ok = !empty(c.values[k]);
      return { what: `state ${k}`, ok, why: ok ? '' : `The step finished but state "${k}" was not set.` };
    }),
  ];
}
