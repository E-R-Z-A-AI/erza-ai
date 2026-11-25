import path from 'node:path';

const MARKDOWN = /\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^)]*)?\)/g;
const WIKI = /\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g;
// A path-like word with an extension: "docs/plan.md", "./a.txt", "..\\notes\\b.md". Only ones that resolve count.
const BARE = /(?<![\p{L}\p{N}_/\\.:-])((?:\.{1,2}[\\/])*(?:[\p{L}\p{N}_-][\p{L}\p{N}_.-]*[\\/])*[\p{L}\p{N}_-][\p{L}\p{N}_.-]*\.[A-Za-z][A-Za-z0-9]{0,5})(?![\p{L}\p{N}_/\\])/gu;

export interface LinkTargets { byPath: Map<string, string>; byStem: Map<string, string[]> }

const stem = (p: string) => path.posix.basename(p).replace(/\.[^.]+$/, '').toLowerCase();

export function linkTargets(paths: string[]): LinkTargets {
  const byPath = new Map<string, string>();
  const byStem = new Map<string, string[]>();
  for (const p of paths) {
    byPath.set(p.toLowerCase(), p);
    byStem.set(stem(p), [...(byStem.get(stem(p)) ?? []), p]);
  }
  return { byPath, byStem };
}

function decoded(ref: string): string {
  try { return decodeURIComponent(ref); } catch { return ref; }
}

function byPath(from: string, ref: string, targets: LinkTargets): string | null {
  const clean = decoded(ref.replace(/[#?].*$/, '')).replace(/\\/g, '/');
  if (!clean || /^[a-z][a-z0-9+.-]*:/i.test(clean)) return null;
  const candidates = clean.startsWith('/') ? [clean.slice(1)] : [path.posix.join(path.posix.dirname(from), clean), clean];
  for (const candidate of candidates) {
    const normal = path.posix.normalize(candidate);
    if (normal.startsWith('../')) continue;
    const hit = targets.byPath.get(normal.toLowerCase());
    if (hit) return hit;
  }
  return null;
}

function byName(from: string, name: string, targets: LinkTargets): string | null {
  const direct = byPath(from, name, targets) ?? byPath(from, `${name}.md`, targets);
  if (direct) return direct;
  const same = targets.byStem.get(stem(name.trim())) ?? [];
  const folder = path.posix.dirname(from);
  return same.find((p) => path.posix.dirname(p) === folder) ?? same[0] ?? null;
}

// Files this file names: Markdown links, [[wiki links]] and relative paths in plain text that resolve to an indexed file.
export function fileLinks(from: string, text: string, targets: LinkTargets): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(MARKDOWN)) { const hit = byPath(from, m[1], targets); if (hit) found.add(hit); }
  for (const m of text.matchAll(WIKI)) { const hit = byName(from, m[1], targets); if (hit) found.add(hit); }
  for (const m of text.matchAll(BARE)) { const hit = byPath(from, m[1], targets); if (hit) found.add(hit); }
  found.delete(from);
  return [...found];
}
