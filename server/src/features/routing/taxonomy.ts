import fs from 'node:fs';
import { TASK_KINDS, type ProjectKind, type TaskKind } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { splitWords } from './kinds.ts';

export interface Domain { id: string; kinds: TaskKind[]; words: string[]; sources: Record<string, string> }

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim().toLowerCase()) : []);

export function domainOf(raw: any): Domain | null {
  if (typeof raw?.id !== 'string' || !raw.id.trim()) return null;
  const sources = Object.fromEntries(Object.entries(raw.sources ?? {}).filter(([, why]) => typeof why === 'string' && why.trim()));
  return { id: raw.id.trim(), kinds: strings(raw.kinds).filter((k): k is TaskKind => (TASK_KINDS as readonly string[]).includes(k)), words: strings(raw.words), sources: sources as Record<string, string> };
}

const read = (file: string): Domain[] => {
  const list = (JSON.parse(fs.readFileSync(file, 'utf8')) as { domains?: unknown }).domains;
  return Array.isArray(list) ? list.map(domainOf).filter((d): d is Domain => d !== null) : [];
};

// Read on every request so an edit to your file applies without a restart; a bad file is skipped, never fatal.
export function loadTaxonomy(config: Pick<Config, 'taxonomyFile' | 'taxonomyUserFile'>): { domains: Domain[]; problem: string | null } {
  const byId = new Map(read(config.taxonomyFile).map((d) => [d.id, d]));
  let problem: string | null = null;
  if (fs.existsSync(config.taxonomyUserFile)) {
    try { for (const d of read(config.taxonomyUserFile)) byId.set(d.id, d); }
    catch (e) { problem = `Your taxonomy file ${config.taxonomyUserFile} was not used: ${(e as Error).message}.`; }
  }
  return { domains: [...byId.values()], problem };
}

// The domain with the most words in the request; a tie goes to the one listed first. With no word, a software
// project reads as code and any other project as none, so general work never lands in code by default.
export function classifyDomain(text: string, projectKind: ProjectKind, domains: Domain[]): { id: string; why: string } | null {
  const tokens = splitWords(text);
  let best: { id: string; hits: string[] } | null = null;
  for (const d of domains) {
    const hits = [...new Set(tokens.filter((t) => d.words.includes(t)))];
    if (hits.length > (best?.hits.length ?? 0)) best = { id: d.id, hits };
  }
  if (best) return { id: best.id, why: `it says "${best.hits[0]}"` };
  return projectKind === 'software' && domains.some((d) => d.id === 'code') ? { id: 'code', why: 'the project is software' } : null;
}
