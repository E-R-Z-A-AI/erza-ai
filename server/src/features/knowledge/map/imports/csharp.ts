import path from 'node:path';
import type { FileSet, ImportLinks } from './files.ts';

export const CS_TYPES = new Set(['cs', 'csproj']);

const NAMESPACE = /^\s*namespace\s+([\w.]+)/gm;
const USING = /^\s*(global\s+)?using\s+(?:static\s+)?(?:\w+\s*=\s*)?([\w.]+)\s*;/gm;
const TYPE = /\b(?:class|interface|record|struct|enum)\s+([A-Z]\w*)/g;
const WORD = /\b[A-Z]\w*/g;
const PROJECT_REFERENCE = /<ProjectReference\b[^>]*\bInclude\s*=\s*"([^"]+)"/g;

export interface CsFacts { namespaces: string[]; usings: string[]; globals: string[]; types: string[]; words: Set<string> }

export function csFacts(text: string): CsFacts {
  const usings: string[] = [];
  const globals: string[] = [];
  for (const m of text.matchAll(USING)) (m[1] ? globals : usings).push(m[2]);
  return { namespaces: [...text.matchAll(NAMESPACE)].map((m) => m[1]), usings, globals, types: [...new Set([...text.matchAll(TYPE)].map((m) => m[1]))], words: new Set(text.match(WORD)) };
}

export const projectReferences = (text: string): string[] => [...text.matchAll(PROJECT_REFERENCE)].map((m) => m[1].replace(/\\/g, '/'));

const enclosing = (ns: string): string[] => ns.split('.').map((_, i, parts) => parts.slice(0, i + 1).join('.'));

// A file uses another when it names a type that file declares, in a namespace it can see: its own and enclosing
// ones, its usings and the global usings. A using alone links nothing: a namespace can hold hundreds of files.
// shortcut: global usings are applied repository-wide, not per project; a name clash can add an edge.
export function csLinks(facts: Map<string, CsFacts>, references: Map<string, string[]>, files: FileSet): ImportLinks {
  const declared = new Map<string, Map<string, string[]>>();
  const globals = new Set<string>();
  for (const [file, f] of facts) {
    for (const g of f.globals) globals.add(g);
    for (const ns of f.namespaces) {
      const types = declared.get(ns) ?? new Map<string, string[]>();
      for (const t of f.types) types.set(t, [...(types.get(t) ?? []), file]);
      declared.set(ns, types);
    }
  }
  const roots = new Set([...declared.keys()].map((ns) => ns.split('.')[0]));
  const edges: ImportLinks['edges'] = [];
  let unresolved = 0;
  for (const [from, f] of facts) {
    const visible = new Set([...f.namespaces.flatMap(enclosing), ...f.usings, ...globals]);
    for (const u of f.usings) if (!declared.has(u) && roots.has(u.split('.')[0]) && !declared.has(u.split('.').slice(0, -1).join('.'))) unresolved++;
    const to = new Set<string>();
    for (const ns of visible) {
      const types = declared.get(ns);
      if (!types) continue;
      if (types.size < f.words.size) { for (const [t, owners] of types) if (f.words.has(t)) for (const o of owners) to.add(o); }
      else for (const w of f.words) for (const o of types.get(w) ?? []) to.add(o);
    }
    to.delete(from);
    for (const t of to) edges.push({ from, to: t });
  }
  for (const [from, refs] of references) {
    for (const ref of refs) {
      const to = files.get(path.posix.join(path.posix.dirname(from), ref));
      if (to) edges.push({ from, to }); else unresolved++;
    }
  }
  return { edges, unresolved };
}
