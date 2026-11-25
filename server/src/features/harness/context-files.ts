import fs from 'node:fs';
import path from 'node:path';
import type { Attention, ScanFinding } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { scanText } from '../../shared/scan.ts';

const SAYS: Record<ScanFinding['kind'], { severity: Attention['severity']; what: string }> = {
  tags: { severity: 'warning', what: 'contains hidden characters' },
  bidi: { severity: 'warning', what: 'contains hidden characters' },
  invisible: { severity: 'warning', what: 'contains hidden characters' },
  steering: { severity: 'warning', what: 'has text that may try to redirect an agent (a phrase check, not a verdict)' },
  homoglyph: { severity: 'info', what: 'has a word with look-alike letters from another alphabet' },
  unchecked: { severity: 'info', what: 'is longer than the check reads; the rest was not checked' },
};

function listFiles(root: string, config: Config): string[] {
  const files: string[] = [];
  const visit = (rel: string) => {
    if (files.length >= config.scanContextFileLimit) return;
    let stat: fs.Stats;
    try { stat = fs.lstatSync(path.join(root, rel)); } catch { return; }
    if (stat.isDirectory()) for (const name of fs.readdirSync(path.join(root, rel)).sort()) visit(path.join(rel, name));
    else if (stat.isFile()) files.push(rel);
  };
  for (const rel of config.scanContextFiles) visit(rel);
  return files;
}

function readHead(file: string, bytes: number): string | null {
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(Math.min(bytes, fs.fstatSync(fd).size));
    const head = buffer.subarray(0, fs.readSync(fd, buffer, 0, buffer.length, 0));
    return head.includes(0) ? null : head.toString('utf8');
  } finally { fs.closeSync(fd); }
}

// Agent runtimes load these files themselves, so nothing is blocked: the person is told what the check finds.
export function contextFileChecks(root: string, config: Config): Attention[] {
  const items: Attention[] = [];
  for (const rel of listFiles(root, config)) {
    let text: string | null;
    try { text = readHead(path.join(root, rel), config.scanMaxChars * 4); } catch { continue; }
    if (!text) continue;
    const shown = rel.split(path.sep).join('/');
    const seen = new Set<string>();
    for (const f of scanText(text, config)) {
      const says = SAYS[f.kind];
      if (seen.has(says.what)) continue;
      seen.add(says.what);
      items.push({ severity: says.severity, area: 'context files', text: `${shown} ${says.what} at line ${f.line}.` });
    }
  }
  return items;
}
