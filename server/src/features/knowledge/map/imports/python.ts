import path from 'node:path';
import type { FileSet, ImportLinks } from './files.ts';

export const PY_TYPES = new Set(['py']);

const IMPORT = /^[ \t]*import[ \t]+([\w.]+(?:[ \t]+as[ \t]+\w+)?(?:[ \t]*,[ \t]*[\w.]+(?:[ \t]+as[ \t]+\w+)?)*)/gm;
const FROM = /^[ \t]*from[ \t]+(\.*)([\w.]*)[ \t]+import[ \t]+(\([^)]*\)|[^\n#]+)/gm;

export interface PyImport { dots: number; module: string; names: string[] }

export function pyImports(text: string): PyImport[] {
  const out: PyImport[] = [];
  for (const m of text.matchAll(IMPORT)) for (const part of m[1].split(',')) out.push({ dots: 0, module: part.trim().split(/\s+/)[0], names: [] });
  for (const m of text.matchAll(FROM)) out.push({ dots: m[1].length, module: m[2], names: m[3].replace(/[()\\]/g, ' ').split(',').map((n) => n.trim().split(/\s+/)[0]).filter((n) => /^\w+$/.test(n)) });
  return out;
}

function moduleFile(base: string, module: string, files: FileSet): string | null {
  const rel = path.posix.join(base, ...module.split('.').filter(Boolean));
  return files.get(`${rel}.py`) ?? files.get(`${rel}/__init__.py`);
}

// Relative imports from the importing file's package; absolute ones from the root or any folder above the file
// (src/ layouts). "from pkg import name" also counts pkg/name.py when name is a module.
export function pyLinks(imports: Map<string, PyImport[]>, files: FileSet): ImportLinks {
  const local = new Set([...imports.keys()].flatMap((p) => p.replace(/\.py$/, '').split('/')));
  const edges: ImportLinks['edges'] = [];
  let unresolved = 0;
  for (const [from, list] of imports) {
    const dir = path.posix.dirname(from);
    const ancestors: string[] = [];
    for (let d = dir; ; d = path.posix.dirname(d)) { ancestors.push(d === '.' ? '' : d); if (d === '.' || d === '/') break; }
    for (const { dots, module, names } of list) {
      const bases = dots ? [path.posix.join(dir, ...Array<string>(dots - 1).fill('..'))] : ancestors;
      const found = new Set<string>();
      for (const base of bases) {
        const hit = moduleFile(base, module, files);
        if (hit) found.add(hit);
        for (const n of names) { const sub = moduleFile(base, `${module}.${n}`, files); if (sub) found.add(sub); }
        if (found.size) break;
      }
      found.delete(from);
      for (const to of found) edges.push({ from, to });
      if (!found.size && (dots > 0 || local.has(module.split('.')[0]))) unresolved++;
    }
  }
  return { edges, unresolved };
}
