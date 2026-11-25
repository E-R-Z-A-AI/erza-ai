import fs from 'node:fs';
import path from 'node:path';
import type { CardLink } from '../../../../../contracts/api.ts';

const LINK = /\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const EXTERNAL = /^([a-z][a-z0-9+.-]*:|#|\/\/)/i;

// Local files a project document points at, each checked against the tree as it is now.
export function documentLinks(root: string, from: string, markdown: string | null, max: number): CardLink[] {
  if (!markdown) return [];
  const seen = new Set<string>();
  const out: CardLink[] = [];
  for (const m of markdown.matchAll(LINK)) {
    const raw = m[1].split('#')[0];
    if (!raw || EXTERNAL.test(raw)) continue;
    let target: string;
    try { target = path.posix.normalize(decodeURIComponent(raw).replace(/\\/g, '/')).replace(/^\.\//, ''); } catch { continue; }
    if (target.startsWith('../') || seen.has(target)) continue;
    seen.add(target);
    out.push({ kind: 'reference', from, target, broken: !fs.existsSync(path.join(root, target)) });
    if (out.length >= max) break;
  }
  return out;
}
