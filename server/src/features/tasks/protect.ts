import path from 'node:path';
import { isSensitive } from '../artifacts/index.ts';
import { readText } from '../../shared/paths.ts';

const GLOB = /[*?[{]/;
const BACK = String.fromCharCode(92);

export const norm = (p: string): string => p.trim().split(BACK).join('/').replace(/^(\.\/)+/, '').replace(/\/+$/, '');

export function tooBroad(p: string): boolean {
  const n = norm(p);
  if (n === '' || n === '.') return true;
  const i = n.search(GLOB);
  return i === 0 || (i > 0 && n.slice(0, i).split('/').join('') === '');
}

// The folder a pattern is rooted in: 'src/**' is rooted in 'src', 'src/a.ts' in itself.
function rootOf(n: string): string {
  const i = n.search(GLOB);
  return i < 0 ? n : n.slice(0, n.slice(0, i).lastIndexOf('/') + 1).replace(/\/$/, '');
}

const covers = (a: string, b: string) => a === b || a.startsWith(`${b}/`);

// Scopes the project itself marks protected, read tolerantly: a missing or odd file adds nothing.
export function projectProtected(root: string, limitChars: number): string[] {
  const text = readText(root, path.join(root, '.agents', 'harness', 'scopes.json'), limitChars);
  if (text === null) return [];
  try {
    const scopes = (JSON.parse(text) as { scopes?: unknown }).scopes;
    if (!Array.isArray(scopes)) return [];
    return scopes.flatMap((s: { protected?: unknown; paths?: unknown }) => (s?.protected === true && Array.isArray(s.paths) ? s.paths.filter((p): p is string => typeof p === 'string') : []))
      .map((p) => rootOf(norm(p))).filter(Boolean);
  } catch { return []; }
}

export function protectedHits(writes: string[], protectedPrefixes: string[]): string[] {
  const prot = protectedPrefixes.map((p) => norm(p).toLowerCase()).filter(Boolean);
  return [...new Set(writes.filter((w) => {
    const n = norm(w).toLowerCase();
    if (isSensitive(n)) return true;
    const root = rootOf(n);
    return prot.some((p) => covers(root, p) || covers(p, root));
  }))];
}
