import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Facet, SkillDetail, SkillFile, SkillOrigin, SkillScope, SkillsResponse, SkillSummary } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { isWithin } from '../../shared/paths.ts';
import { contentKey, foldCopies } from './copies.ts';
import { parseSkillHead } from './frontmatter.ts';
import type { GraphEntry } from './graph/graph.ts';
import { entryOf, graphEntry } from './graph/links.ts';

export interface SkillProject { id: string; name: string; path: string }
interface Root { dir: string; scope: SkillScope; collection: string; projectId: string | null; containIn: string | null }
interface Scan { skills: SkillSummary[]; errors: string[]; at: number; entries: Map<string, GraphEntry>; alias: Map<string, string> }

export interface SkillQuery { q?: string; scope?: string; collection?: string; ids?: string[]; offset?: number; limit?: number }

export const PROJECT_SKILL_DIRS = ['.claude/skills', '.agents/skills', '.codex/skills'];
const FILE_KINDS: Record<string, SkillFile['kind']> = { scripts: 'script', references: 'reference', reference: 'reference', assets: 'asset' };

const tilde = (p: string) => (isWithin(os.homedir(), p) ? `~${p.slice(os.homedir().length).split(path.sep).join('/')}` : p);

function facets(values: string[]): Facet[] {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

function readHead(file: string, chars: number): string {
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(chars);
    return buffer.toString('utf8', 0, fs.readSync(fd, buffer, 0, chars, 0));
  } finally { fs.closeSync(fd); }
}

// Standard SKILL.md skills found where they already live. Only each file's head is read to list them; the body
// and the bundled files of one skill are read when that skill is opened. Nothing in a skill is ever executed here.
export class SkillLibrary {
  readonly config: Config;
  private readonly projects: () => SkillProject[];
  private readonly extraRoots: () => string[];
  private readonly originOf: (file: string) => SkillOrigin | null;
  private cache: Scan | null = null;

  constructor(config: Config, projects: () => SkillProject[], extraRoots: () => string[] = () => [], originOf: (file: string) => SkillOrigin | null = () => null) {
    this.config = config;
    this.projects = projects;
    this.extraRoots = extraRoots;
    this.originOf = originOf;
  }

  refresh(): void { this.cache = null; }

  search(query: SkillQuery = {}, rescan = false): SkillsResponse {
    const scan = this.scan(rescan);
    const terms = (query.q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    const matched = scan.skills.filter((s) => {
      if (query.ids && !query.ids.includes(s.id)) return false;
      if (query.scope && s.scope !== query.scope) return false;
      if (query.collection && s.collection !== query.collection) return false;
      const hay = `${s.name}\n${s.description}\n${s.collection}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
    const offset = Math.max(0, query.offset ?? 0);
    const limit = Math.min(Math.max(1, query.limit ?? this.config.pageSize), this.config.pageSize);
    return {
      skills: matched.slice(offset, offset + limit), total: matched.length, offset,
      scopes: facets(scan.skills.map((s) => s.scope)), collections: facets(scan.skills.map((s) => s.collection)),
      scannedAt: new Date(scan.at).toISOString(), errors: scan.errors,
    };
  }

  all(): SkillSummary[] { return this.scan().skills; }

  find(id: string): SkillSummary | undefined {
    const scan = this.scan();
    const wanted = scan.alias.get(id) ?? id;
    return scan.skills.find((s) => s.id === wanted);
  }

  graphEntry(skill: SkillSummary): GraphEntry { return this.scan().entries.get(skill.id) ?? graphEntry(skill, this.config.skillGraphBodyChars); }

  detail(id: string): SkillDetail {
    const skill = this.find(id);
    if (!skill) throw new HttpError('No such skill. It may have been moved or removed; rescan the library.', 404);
    const limit = this.config.fileLimitChars;
    let text: string;
    try { text = readHead(skill.path, limit * 4); } catch { throw new HttpError(`The skill file ${skill.path} can no longer be read.`, 410); }
    const head = parseSkillHead(text);
    const files: SkillFile[] = [];
    const filesTruncated = !this.listFiles(path.dirname(skill.path), '', files, 3);
    return {
      ...skill, body: head.body.slice(0, limit), truncated: head.body.length > limit,
      license: head.fields.license ?? null, allowedTools: head.fields['allowed-tools'] ?? null, metadata: head.metadata,
      files: files.sort((a, b) => a.path.localeCompare(b.path)), filesTruncated,
    };
  }

  private scan(force = false): Scan {
    if (!force && this.cache && Date.now() - this.cache.at < this.config.skillCacheMs) return this.cache;
    const errors: string[] = [];
    const byRealPath = new Map<string, SkillSummary>();
    const texts = new Map<SkillSummary, string>();
    for (const root of this.roots(errors)) {
      if (!fs.existsSync(root.dir)) continue;
      let entries: string[];
      try { entries = fs.readdirSync(root.dir); } catch (e) { errors.push(`${tilde(root.dir)}: ${(e as Error).message}`); continue; }
      for (const name of entries) {
        const direct = path.join(root.dir, name, 'SKILL.md');
        // One level of grouping folders is common (a vendor or ".system" folder holding several skills).
        const candidates = fs.existsSync(direct) ? [direct] : this.children(path.join(root.dir, name));
        for (const file of candidates) this.read(file, root, byRealPath, texts);
      }
    }
    const { kept: unique, alias } = foldCopies([...byRealPath.values()], (s) => this.contentKeyOf(s));
    const names = new Map<string, number>();
    for (const s of unique) names.set(s.name.toLowerCase(), (names.get(s.name.toLowerCase()) ?? 0) + 1);
    for (const s of unique) s.sameName = (names.get(s.name.toLowerCase()) ?? 1) - 1;
    const skills = unique.sort((a, b) => a.name.localeCompare(b.name) || a.collection.localeCompare(b.collection));
    const entries = new Map(skills.map((s) => [s.id, entryOf(s, texts.get(s) ?? '')]));
    this.cache = { skills, errors, at: Date.now(), entries, alias };
    return this.cache;
  }

  private contentKeyOf(s: SkillSummary): string {
    try { return contentKey(fs.readFileSync(s.path, 'utf8')); } catch { return s.id; }
  }

  private children(dir: string): string[] {
    try {
      if (!fs.statSync(dir).isDirectory()) return [];
      return fs.readdirSync(dir).map((n) => path.join(dir, n, 'SKILL.md')).filter((f) => fs.existsSync(f));
    } catch { return []; }
  }

  // One read serves the listing (its head) and the skill graph (its body).
  private read(file: string, root: Root, into: Map<string, SkillSummary>, texts: Map<SkillSummary, string>): void {
    try {
      const real = fs.realpathSync.native(file);
      // A repository's skill folder may link anywhere; only files really inside the repository are listed for it.
      if (root.containIn && !isWithin(fs.realpathSync.native(root.containIn), real)) return;
      if (into.has(real) || !fs.statSync(real).isFile()) return;
      const text = readHead(real, Math.max(this.config.skillHeadChars, this.config.skillGraphBodyChars));
      const head = parseSkillHead(text.slice(0, this.config.skillHeadChars));
      const skill: SkillSummary = {
        id: createHash('sha256').update(real).digest('hex').slice(0, 16),
        name: head.fields.name || path.basename(path.dirname(file)),
        description: head.fields.description ?? '',
        scope: root.scope, collection: head.metadata.category || root.collection, path: file,
        compatibility: head.fields.compatibility ?? null, projectId: root.projectId, sameName: 0, origin: this.originOf(file),
      };
      into.set(real, skill);
      texts.set(skill, text.slice(0, this.config.skillGraphBodyChars));
    } catch { /* unreadable or vanished between listing and reading: not a skill today */ }
  }

  private roots(errors: string[]): Root[] {
    const roots: Root[] = [...this.config.skillRoots, ...this.extraRoots().filter((d) => !this.config.skillRoots.includes(d))].map((dir) => ({ dir, scope: 'user', collection: tilde(dir), projectId: null, containIn: null }));
    if (fs.existsSync(this.config.pluginManifest)) {
      try {
        const manifest = JSON.parse(fs.readFileSync(this.config.pluginManifest, 'utf8')) as { plugins?: Record<string, { installPath?: unknown; lastUpdated?: unknown }[]> };
        for (const [key, installs] of Object.entries(manifest.plugins ?? {})) {
          const listed = (Array.isArray(installs) ? installs : []).filter((i) => typeof i?.installPath === 'string');
          const newest = listed.reduce((best, i) => (String(i.lastUpdated ?? '') >= String(best.lastUpdated ?? '') ? i : best), listed[0]);
          if (newest) roots.push({ dir: path.join(newest.installPath as string, 'skills'), scope: 'plugin', collection: key.split('@')[0], projectId: null, containIn: null });
        }
      } catch (e) { errors.push(`Installed plugins could not be read: ${(e as Error).message}`); }
    }
    for (const p of this.projects()) {
      for (const sub of PROJECT_SKILL_DIRS) roots.push({ dir: path.join(p.path, sub), scope: 'project', collection: p.name, projectId: p.id, containIn: p.path });
    }
    return roots;
  }

  // Names and sizes only, links not followed. False when the listing was cut at the limit.
  private listFiles(dir: string, prefix: string, into: SkillFile[], depth: number): boolean {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return true; }
    for (const e of entries) {
      const rel = prefix ? `${prefix}/${e.name}` : e.name;
      if (e.isDirectory()) { if (depth > 0 && !this.listFiles(path.join(dir, e.name), rel, into, depth - 1)) return false; continue; }
      if (!e.isFile() || rel === 'SKILL.md') continue;
      if (into.length >= this.config.skillFileLimit) return false;
      let bytes = 0;
      try { bytes = fs.statSync(path.join(dir, e.name)).size; } catch { /* listed without a size */ }
      into.push({ path: rel, kind: FILE_KINDS[rel.split('/')[0]] ?? 'other', bytes });
    }
    return true;
  }
}
