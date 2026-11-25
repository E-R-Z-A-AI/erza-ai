import path from 'node:path';
import type { FileSet, ImportLinks } from './files.ts';

export const TS_TYPES = new Set(['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs']);

const FROM = /\b(?:import|export)\s[^'"`;]*?\bfrom\s*['"]([^'"\n]+)['"]/g;
const SIDE_EFFECT = /\bimport\s*['"]([^'"\n]+)['"]/g;
const CALL = /\b(?:require|import)\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g;
const SUFFIXES = ['', '.ts', '.tsx', '.d.ts', '.js', '.jsx', '.mjs', '.cjs', '/index.ts', '/index.tsx', '/index.js', '/index.jsx'];

export interface TsConfig { dir: string; base: string; paths: [string, string[]][] }

export function tsSpecifiers(text: string): string[] {
  const found = new Set<string>();
  for (const re of [FROM, SIDE_EFFECT, CALL]) for (const m of text.matchAll(re)) found.add(m[1]);
  return [...found];
}

// JSONC: comments and trailing commas go, strings are kept as they are (a "$schema" URL holds "//").
function jsonc(text: string): unknown {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      const end = /"(?:[^"\\\n]|\\.)*"/y;
      end.lastIndex = i;
      const m = end.exec(text);
      if (!m) break;
      out += m[0];
      i += m[0].length - 1;
    } else if (c === '/' && text[i + 1] === '/') i = text.indexOf('\n', i) === -1 ? text.length : text.indexOf('\n', i) - 1;
    else if (c === '/' && text[i + 1] === '*') i = text.indexOf('*/', i + 2) === -1 ? text.length : text.indexOf('*/', i + 2) + 1;
    else out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

export function tsConfig(file: string, text: string): TsConfig | null {
  try {
    const options = (jsonc(text) as { compilerOptions?: { baseUrl?: unknown; paths?: unknown } }).compilerOptions ?? {};
    const dir = path.posix.dirname(file);
    const paths = options.paths && typeof options.paths === 'object' ? Object.entries(options.paths as Record<string, unknown>).map(([k, v]): [string, string[]] => [k, Array.isArray(v) ? v.filter((t): t is string => typeof t === 'string') : []]) : [];
    if (typeof options.baseUrl !== 'string' && !paths.length) return null;
    return { dir, base: path.posix.join(dir, typeof options.baseUrl === 'string' ? options.baseUrl : '.'), paths };
  } catch { return null; }
}

function resolve(candidate: string, files: FileSet): string | null {
  const bases = new Set([candidate, candidate.replace(/\.(?:m|c)?jsx?$/, '')]);
  for (const base of bases) for (const suffix of SUFFIXES) { const hit = files.get(base + suffix); if (hit) return hit; }
  return null;
}

// Relative specifiers, and the tsconfig "paths"/"baseUrl" of the nearest tsconfig.json; package imports are not ours to resolve.
export function tsLinks(specifiers: Map<string, string[]>, configs: TsConfig[], files: FileSet): ImportLinks {
  const byDir = new Map(configs.map((c) => [c.dir, c]));
  const nearest = (file: string): TsConfig | null => {
    for (let dir = path.posix.dirname(file); ; dir = path.posix.dirname(dir)) {
      const hit = byDir.get(dir);
      if (hit) return hit;
      if (dir === '.' || dir === '/' || dir === '') return null;
    }
  };
  const edges: ImportLinks['edges'] = [];
  let unresolved = 0;
  for (const [from, specs] of specifiers) {
    const config = nearest(from);
    for (const spec of specs) {
      let to: string | null = null;
      let local = spec.startsWith('.');
      if (local) to = resolve(path.posix.join(path.posix.dirname(from), spec), files);
      else if (config) {
        for (const [pattern, targets] of config.paths) {
          const star = pattern.indexOf('*');
          const matched = star === -1 ? (spec === pattern ? '' : null) : (spec.startsWith(pattern.slice(0, star)) && spec.endsWith(pattern.slice(star + 1)) ? spec.slice(star, spec.length - (pattern.length - star - 1)) : null);
          if (matched === null) continue;
          local = true;
          for (const target of targets) { to = resolve(path.posix.join(config.base, target.replace('*', matched)), files); if (to) break; }
          if (to) break;
        }
        to ??= resolve(path.posix.join(config.base, spec), files);
      }
      if (to && to !== from) edges.push({ from, to });
      else if (!to && local) unresolved++;
    }
  }
  return { edges, unresolved };
}
