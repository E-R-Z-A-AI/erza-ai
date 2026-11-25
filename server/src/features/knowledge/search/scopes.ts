import fs from 'node:fs';
import path from 'node:path';
import type { KnowledgeScope } from '../../../../../contracts/api.ts';
import type { Config } from '../../../shared/config.ts';
import { foldedTerms } from '../../../shared/text.ts';
import { readText } from '../../../shared/paths.ts';
import { readIndex } from '../readers.ts';
import { type Fused, weak } from './hybrid.ts';
import type { PassageRow } from './store.ts';

interface Known { scope: KnowledgeScope; words: Set<string>; roots: string[] }

// shortcut: scopes and their context titles are re-read only when the index file changes, so an edited context file shows after the next rebuild.
const held = new Map<string, { stamp: string; known: Known[] }>();

const slashed = (p: string) => p.replace(/\\/g, '/').replace(/^\.\//, '');
const rootOf = (p: string) => slashed(p).replace(/(?:\/\*+)+$/, '').replace(/\/+$/, '');
const titleOf = (text: string) => /^#\s+(.+)$/m.exec(text)?.[1] ?? '';

function known(root: string, config: Config): Known[] {
  const file = path.join(root, '.agents', 'index.generated.json');
  let stamp: string;
  try { const s = fs.statSync(file); stamp = `${s.mtimeMs}:${s.size}`; } catch { return []; }
  const cached = held.get(root);
  if (cached?.stamp === stamp) return cached.known;
  const scopes = readIndex(root, config.fileLimitChars).scopes;
  const list = scopes.map((scope): Known => {
    const titles = scope.contextFiles.map((c) => `${path.basename(c)} ${titleOf(readText(root, path.join(root, c), config.fileLimitChars) ?? '')}`);
    return { scope, words: new Set(foldedTerms([scope.id, ...scope.paths, ...titles].join(' '))), roots: scope.paths.map(rootOf).filter(Boolean) };
  });
  held.set(root, { stamp, known: list });
  return list;
}

const holds = (words: Set<string>, term: string) => words.has(term) || (term.length >= 4 && [...words].some((w) => (w.length >= 4 && (w.startsWith(term) || term.startsWith(w)))));

export interface Steering { scopes: KnowledgeScope[]; roots: string[] }

// The best few scopes whose id, paths or context titles hold the question's words; none when the boost is off.
export function steeringScopes(root: string, config: Config, terms: string[]): Steering | null {
  if (config.knowledgeScopeBoost <= 1 || !terms.length) return null;
  const hits = known(root, config)
    .map((k) => ({ k, n: terms.filter((t) => holds(k.words, t)).length }))
    .filter((x) => x.n >= config.knowledgeScopeMinTerms)
    .sort((a, b) => b.n - a.n)
    .slice(0, config.knowledgeScopeTop);
  return hits.length ? { scopes: hits.map((h) => h.k.scope), roots: hits.flatMap((h) => h.k.roots) } : null;
}

// Hits under the scopes' paths score higher, their entry files join the candidates, and files are put in order again.
export function boost(fused: Fused[], steering: Steering, factor: number, firstPassages: (paths: string[]) => PassageRow[]): Fused[] {
  const entry = new Set(steering.scopes.flatMap((s) => s.entryFiles.map(slashed)));
  const inside = (p: string) => entry.has(p) || steering.roots.some((r) => p === r || p.startsWith(`${r}/`));
  const files = new Map<string, Fused[]>();
  for (const h of fused) files.set(h.row.path, [...(files.get(h.row.path) ?? []), h]);
  const top = fused[0]?.score ?? 1;
  for (const row of firstPassages([...entry].filter((p) => !files.has(p)))) files.set(row.path, [{ row, score: top / factor, partial: false, byMeaning: false }]);
  const lifted = [...files].map(([p, hits]) => (inside(p) ? hits.map((h) => ({ ...h, score: Number((h.score * factor).toFixed(6)) })) : hits));
  return lifted.sort((a, b) => Number(weak(a[0])) - Number(weak(b[0])) || b[0].score - a[0].score).flat();
}
