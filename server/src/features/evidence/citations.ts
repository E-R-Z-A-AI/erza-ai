import fs from 'node:fs';
import path from 'node:path';
import type { EvidenceCheck } from '../../../../contracts/api.ts';

const LINK = /\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const BARE_URL = /(?<![(\w])https?:\/\/[^\s)>\]]+/g;
const WEB = /^https?:\/\//i;
const SKIP = /^([a-z][a-z0-9+.-]*:|#)/i;

export interface Citations { local: number; broken: string[]; web: number }

// What a written document cites: local files are checked against the tree, web links are only counted.
export function readCitations(root: string, file: string, text: string): Citations {
  const out: Citations = { local: 0, broken: [], web: 0 };
  const dir = path.dirname(path.join(root, file));
  for (const m of text.matchAll(LINK)) {
    const target = m[1].split('#')[0];
    if (!target) continue;
    if (WEB.test(target)) { out.web++; continue; }
    if (SKIP.test(target)) continue;
    out.local++;
    let resolved: string;
    try { resolved = path.resolve(dir, decodeURIComponent(target)); } catch { out.broken.push(`${file} → ${target}`); continue; }
    if (!fs.existsSync(resolved)) out.broken.push(`${file} → ${target}`);
  }
  out.web += [...text.matchAll(BARE_URL)].length;
  return out;
}

export function collectCitations(root: string, docs: string[], readBytes: number): Citations {
  const all: Citations = { local: 0, broken: [], web: 0 };
  for (const file of docs) {
    let text: string;
    try { text = fs.readFileSync(path.join(root, file), 'utf8').slice(0, readBytes); } catch { continue; }
    const c = readCitations(root, file, text);
    all.local += c.local; all.web += c.web; all.broken.push(...c.broken);
  }
  return all;
}

// Coverage is stated plainly: only local citations can be checked here, so web sources and claims stay unverified.
export function citationsCheck(root: string, docs: string[], limits: { readBytes: number; shown: number }, all: Citations = collectCitations(root, docs, limits.readBytes)): EvidenceCheck | null {
  if (!docs.length) return null;
  const unchecked = all.web ? ` ${all.web} web link${all.web === 1 ? ' was' : 's were'} not opened, and statements are not checked against their sources.` : ' Statements are not checked against their sources.';
  if (all.broken.length) {
    const shown = all.broken.slice(0, limits.shown).join(', ') + (all.broken.length > limits.shown ? ` and ${all.broken.length - limits.shown} more` : '');
    return { id: 'citations', verdict: 'warn', reason: `${all.broken.length} of ${all.local} file citations point at files that do not exist: ${shown}.${unchecked}` };
  }
  return { id: 'citations', verdict: 'pass', reason: all.local ? `All ${all.local} file citations in the written documents exist.${unchecked}` : `The written documents cite no local file.${unchecked}` };
}
