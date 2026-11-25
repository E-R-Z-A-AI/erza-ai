import fs from 'node:fs';
import path from 'node:path';
import type { TaskDetail } from '../../../../contracts/api.ts';
import { listField, sections, splitFrontmatter } from '../../shared/markdown.ts';
import { readText } from '../../shared/paths.ts';
import { blockedReason } from './sections.ts';

// Display-only: validation, evidence and state stay with workflow.ps1; this only shows what the contract files say.

export function contractFiles(root: string, includeDone = false): string[] {
  const tasks = path.join(root, '.agents', 'tasks');
  if (!fs.existsSync(tasks)) return [];
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { if (entry.name !== '_TEMPLATE' && (includeDone || entry.name !== 'done')) walk(full); }
      else if (entry.name === 'CONTRACT.md') found.push(full);
    }
  };
  walk(tasks);
  return found.sort();
}

// Kit 2.0 keeps writes and accept in contract.json; an older contract keeps them in the frontmatter and an accept block.
export function readContractJson(root: string, file: string, limitChars: number): { writes?: string[]; accept?: string[] } | null {
  const text = readText(root, file, limitChars);
  if (text === null) return null;
  try {
    const raw = JSON.parse(text) as { writes?: unknown; accept?: unknown };
    const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined);
    return { writes: strings(raw.writes), accept: strings(raw.accept) };
  } catch { return null; }
}

export function readTaskDetails(root: string, limitChars: number, reasonChars = 400): TaskDetail[] {
  return contractFiles(root).flatMap((file) => {
    const contract = readText(root, file, limitChars);
    if (contract === null) return [];
    const { fields, body } = splitFrontmatter(contract);
    const folder = path.relative(root, path.dirname(file)).split(path.sep).join('/');
    const accept = /```accept\r?\n([\s\S]*?)```/.exec(body)?.[1].split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')) ?? [];
    const json = readContractJson(root, path.join(path.dirname(file), 'contract.json'), limitChars);
    const report = readText(root, path.join(path.dirname(file), 'REPORT.md'), limitChars);
    const contractSections = sections(body.replace(/```accept[\s\S]*?```/, '')).filter((s) => s.text);
    const reportSections = report ? sections(report).filter((s) => s.text) : [];
    return [{
      key: `${fields.scope ?? ''}/${fields.id ?? ''}`,
      folder,
      fields,
      writes: json?.writes ?? listField(fields.writes),
      needs: listField(fields.needs),
      provides: listField(fields.provides),
      readsFirst: listField(fields.reads_first),
      sections: contractSections,
      accept: json?.accept ?? accept,
      reportSections,
      reason: blockedReason(contractSections, reportSections, fields, reasonChars),
      instructions: '',
    }];
  });
}
