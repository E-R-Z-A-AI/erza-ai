import fs from 'node:fs';
import path from 'node:path';
import type { Handoff, KnowledgeEntry, KnowledgeIndex, KnowledgeScope, Skill } from '../../../../contracts/api.ts';
import { splitFrontmatter } from '../../shared/markdown.ts';
import { readText } from '../../shared/paths.ts';
import { PROJECT_SKILL_DIRS } from '../skills/index.ts';

// Display-only readers. Validation and routing stay with workflow.ps1; these only show what the files say.

type Loose = Record<string, unknown>;
const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : typeof v === 'string' && v ? [v] : []);

// The index's scopes and edges as they are written; a field this reader does not know is left out, never guessed.
function scopeOf(raw: Loose): KnowledgeScope | null {
  if (typeof raw.id !== 'string' || !raw.id) return null;
  return { id: raw.id, kind: typeof raw.kind === 'string' ? raw.kind : '', parent: typeof raw.parent === 'string' ? raw.parent : null, paths: list(raw.paths), context: list(raw.context)[0] ?? null, contextFiles: list(raw.context), entryFiles: list(raw.entryFiles), verification: list(raw.verification), dependsOn: list(raw.dependsOn) };
}

export function readIndex(root: string, limitChars: number): KnowledgeIndex {
  const text = readText(root, path.join(root, '.agents', 'index.generated.json'), limitChars);
  if (text === null) return { files: [], scopes: [], edges: [], error: 'No generated index yet (.agents/index.generated.json). Run "Rebuild the generated index".' };
  try {
    const parsed = JSON.parse(text.replace(/^\uFEFF/, '')) as { knowledge?: unknown; scopes?: unknown; edges?: unknown };
    const raw = Array.isArray(parsed.knowledge) ? parsed.knowledge : parsed.knowledge ? [parsed.knowledge] : [];
    return {
      files: raw.map((k) => k as Loose).map((k) => ({ path: String(k.path ?? ''), lines: Number(k.lines ?? 0) || 0, reachable: Boolean(k.reachable) })),
      scopes: (Array.isArray(parsed.scopes) ? parsed.scopes : []).flatMap((s) => { const scope = scopeOf(s as Loose); return scope ? [scope] : []; }),
      edges: (Array.isArray(parsed.edges) ? parsed.edges : []).map((e) => e as Loose).filter((e) => typeof e.from === 'string' && typeof e.to === 'string').map((e) => ({ from: e.from as string, to: e.to as string })),
      error: null,
    };
  } catch (error) {
    return { files: [], scopes: [], edges: [], error: `The generated index is not valid JSON: ${(error as Error).message}` };
  }
}

// The document an agent reads first: .agents/ROUTER.md in a kit before 2.0, AGENTS.md since (2.0 removed the router).
export function readEntry(root: string, limitChars: number): KnowledgeEntry | null {
  for (const rel of ['.agents/ROUTER.md', 'AGENTS.md']) {
    const text = readText(root, path.join(root, ...rel.split('/')), limitChars);
    if (text !== null) return { path: rel, text };
  }
  return null;
}

// The open streams in .agents/handoff/, read from the files when the kit's report is not there to give them.
export function readHandoffFiles(root: string, limitChars: number, maxFiles: number): Handoff[] {
  const dir = path.join(root, '.agents', 'handoff');
  if (!fs.existsSync(dir)) return [];
  const streams: Handoff[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (streams.length >= maxFiles) break;
    if (!entry.isFile() || !/\.md$/i.test(entry.name) || /^(README|_TEMPLATE)\.md$/i.test(entry.name)) continue;
    const text = readText(root, path.join(dir, entry.name), limitChars);
    if (text === null) continue;
    const { fields } = splitFrontmatter(text);
    streams.push({ id: entry.name.replace(/\.md$/i, ''), status: fields.status ?? '', owner: fields.owner ?? '', next: fields.next ?? '', updated: fields.updated ?? '', stale: false });
  }
  return streams.sort((a, b) => b.updated.localeCompare(a.updated));
}

// Project-level skills only: the user's private folders are not scanned.
export function readSkills(root: string, limitChars: number): Skill[] {
  const skills: Skill[] = [];
  for (const base of PROJECT_SKILL_DIRS) {
    const dir = path.join(root, base);
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const text = readText(root, path.join(dir, entry.name, 'SKILL.md'), limitChars);
      if (text === null) continue;
      const { fields } = splitFrontmatter(text);
      skills.push({ name: fields.name || entry.name, description: fields.description ?? '', location: `${base}/${entry.name}/SKILL.md` });
    }
  }
  return skills.sort((a, b) => a.name.localeCompare(b.name));
}
