import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { MEMORY_KINDS, type MemoryEntry, type MemoryKind, type MemoryBasis, type MemoryLink, type MemoryProvenance, type MemorySettings } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { writeAtomic } from '../../shared/store.ts';
import { aboutProject, isActive, quarantineReason, readBasis, readProvenance, renderBasis, renderProvenance } from './provenance.ts';
import { relevance } from './relevance.ts';
import { readUsage, recordUse } from './usage.ts';

const IDENTITY = 'identity.md';
const ENTRIES = 'entries';
const SETTINGS = 'settings.json';
const HEAD = /^---\n([\s\S]*?)\n---\n?/;
const ID = /^[\w-]+$/;

const isKind = (v: unknown): v is MemoryKind => typeof v === 'string' && (MEMORY_KINDS as readonly string[]).includes(v);
const line = (v: string) => v.replace(/\s+/g, ' ').trim();
const render = (e: MemoryEntry) => `---\nkind: ${e.kind}\n${e.projectId ? `project: ${e.projectId}\n` : ''}${e.why ? `why: ${line(e.why)}\n` : ''}${e.alternative ? `alternative: ${line(e.alternative)}\n` : ''}created: ${e.createdAt}\n${renderProvenance(e)}${renderBasis(e.basis)}---\n${e.text}\n`;
// What an entry costs of the session budget: everything a session is told about it.
export const entrySize = (e: Pick<MemoryEntry, 'text' | 'why' | 'alternative'>) => e.text.length + (e.why?.length ?? 0) + (e.alternative?.length ?? 0);
const reaches = (e: Pick<MemoryEntry, 'projectId'>, projectId: string) => !e.projectId || e.projectId === projectId;

// Plain markdown files the person owns: an editor, or any agent tool pointed at the folder, reads the same memory.
// A file written by hand without the header still counts, as a fact for every project.
export interface NewEntry {
  text: unknown; kind: unknown; why?: unknown; alternative?: unknown; projectId: string | null;
  source?: MemoryProvenance['source']; sourceEventId?: string; trust?: MemoryProvenance['trust']; links?: MemoryLink[]; supersedes?: string[]; basis?: MemoryBasis;
}

export class MemoryStore {
  private readonly config: Config;
  private readonly changed: () => void;
  constructor(config: Config, changed: () => void = () => {}) { this.config = config; this.changed = changed; }

  get dir(): string { return this.config.memoryDir; }
  identityPath(): string { return path.join(this.dir, IDENTITY); }

  // Null while there is no profile file.
  identityChangedAt(): number | null {
    try { return fs.statSync(this.identityPath()).mtimeMs; } catch { return null; }
  }

  identity(): string {
    try { return fs.readFileSync(this.identityPath(), 'utf8').replace(/\r\n/g, '\n'); } catch { return ''; }
  }

  saveIdentity(text: unknown): void {
    if (typeof text !== 'string') throw new HttpError('identity must be text.');
    if (text.length > this.config.memoryIdentityChars) throw new HttpError(`Keep the profile under ${this.config.memoryIdentityChars} characters; sessions are given no more than that.`);
    fs.mkdirSync(this.dir, { recursive: true });
    writeAtomic(this.identityPath(), text.replace(/\r\n/g, '\n'));
  }

  settings(): MemorySettings {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(this.dir, SETTINGS), 'utf8')) as Partial<MemorySettings>;
      return {
        paused: raw.paused === true, excludedProjects: Array.isArray(raw.excludedProjects) ? raw.excludedProjects.filter((v): v is string => typeof v === 'string') : [],
        cloudProposals: typeof raw.cloudProposals === 'boolean' ? raw.cloudProposals : this.config.memoryProposalsCloud,
      };
    } catch { return { paused: false, excludedProjects: [], cloudProposals: this.config.memoryProposalsCloud }; }
  }

  setPaused(paused: unknown): void {
    if (typeof paused !== 'boolean') throw new HttpError('paused must be true or false.');
    this.saveSettings({ ...this.settings(), paused });
  }

  setCloudProposals(on: unknown): void {
    if (typeof on !== 'boolean') throw new HttpError('on must be true or false.');
    this.saveSettings({ ...this.settings(), cloudProposals: on });
  }

  setExcluded(projectId: string, excluded: unknown): void {
    if (typeof excluded !== 'boolean') throw new HttpError('excluded must be true or false.');
    const rest = this.settings().excludedProjects.filter((id) => id !== projectId);
    this.saveSettings({ ...this.settings(), excludedProjects: excluded ? [...rest, projectId] : rest });
  }

  withheld(projectId: string): 'paused' | 'excluded' | null {
    const s = this.settings();
    return s.paused ? 'paused' : s.excludedProjects.includes(projectId) ? 'excluded' : null;
  }

  // A project's id is the hash of its folder, so adding the folder again would silently bring back its exclusion and
  // entries. The exclusion goes; the entries stay, detached, until the person moves them to a project again.
  forgetProject(projectId: string): void {
    const s = this.settings();
    if (s.excludedProjects.includes(projectId)) this.saveSettings({ ...s, excludedProjects: s.excludedProjects.filter((id) => id !== projectId) });
    for (const e of this.list()) if (e.projectId === projectId) this.write({ ...e, projectId: `removed-${projectId}`, links: aboutProject(e.links, `removed-${projectId}`) });
  }

  private saveSettings(next: MemorySettings): void {
    fs.mkdirSync(this.dir, { recursive: true });
    writeAtomic(path.join(this.dir, SETTINGS), JSON.stringify(next, null, 2));
    this.changed();
  }

  list(): MemoryEntry[] {
    const dir = path.join(this.dir, ENTRIES);
    let names: string[];
    try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.md') && ID.test(n.slice(0, -3))); } catch { return []; }
    return names.flatMap((n) => this.read(n.slice(0, -3)) ?? []).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  // now is taken after the files are read, so a date read from one (capped at the read) is never later than it.
  current(now?: Date): MemoryEntry[] { const all = this.list(); const at = now ?? new Date(); return all.filter((e) => isActive(e, at)); }
  history(now?: Date): MemoryEntry[] { const all = this.list(); const at = now ?? new Date(); return all.filter((e) => !isActive(e, at)); }

  add(input: NewEntry): MemoryEntry {
    if (this.current().length >= this.config.memoryEntryLimit) throw new HttpError(`Memory holds at most ${this.config.memoryEntryLimit} entries; remove ones that no longer hold.`);
    return this.create(input);
  }

  // Content is never edited in place: a changed text, kind or reason is a new entry that supersedes the old one.
  update(id: string, patch: { text?: unknown; kind?: unknown; why?: unknown; alternative?: unknown; projectId?: string | null }): MemoryEntry {
    const current = this.require(id);
    if (current.status !== 'current') throw new HttpError('Only a current memory can be changed.', 409);
    const text = patch.text === undefined ? current.text : this.text(patch.text);
    const kind = patch.kind === undefined ? current.kind : this.kind(patch.kind);
    const reason = this.reason({ why: patch.why === undefined ? current.why : patch.why, alternative: patch.alternative === undefined ? current.alternative : patch.alternative });
    const projectId = patch.projectId === undefined ? current.projectId : patch.projectId;
    if (text === current.text && kind === current.kind && reason.why === current.why && reason.alternative === current.alternative) {
      const next: MemoryEntry = { ...current, projectId, links: aboutProject(current.links, projectId) };
      this.write(next);
      return next;
    }
    return this.create({ text, kind, ...reason, projectId, links: current.links, ...(current.basis ? { basis: current.basis } : {}), supersedes: [id], source: { kind: 'person', ref: 'edit' }, trust: 'stated' });
  }

  private create(input: NewEntry): MemoryEntry {
    const now = new Date().toISOString();
    const replaced = (input.supersedes ?? []).map((id) => this.require(id));
    for (const o of replaced) if (o.status !== 'current') throw new HttpError('That memory was already superseded.', 409);
    const text = this.text(input.text);
    const reason = this.reason(input);
    const trust = input.trust ?? 'stated';
    const held = quarantineReason([text, reason.why, reason.alternative], this.config, trust === 'stated');
    const entry: MemoryEntry = {
      id: `${now.slice(0, 10)}-${randomUUID().slice(0, 8)}`, kind: this.kind(input.kind), text, ...reason, projectId: input.projectId, createdAt: now,
      source: input.source ?? { kind: 'person', ref: 'web' }, ...(input.sourceEventId ? { sourceEventId: input.sourceEventId } : {}), trust,
      validFrom: now, validUntil: null, recordedAt: now, supersedes: held ? [] : replaced.map((o) => o.id), status: held ? 'quarantined' : 'current',
      links: aboutProject(input.links ?? [], input.projectId), ...(input.basis ? { basis: input.basis } : {}), ...(held ? { quarantine: held } : {}),
    };
    this.write(entry);
    if (!held) for (const o of replaced) this.write({ ...o, status: 'superseded', validUntil: now });
    return entry;
  }

  remove(id: string): void {
    this.require(id);
    fs.rmSync(this.file(id));
    this.changed();
  }

  // All of it while it fits the budget. Past that, the entries sharing most words with the request win, newer first
  // among equals, and are still told newest first.
  // shortcut: word overlap, not meaning; add embeddings if relevant entries keep being left out.
  forSession(projectId: string, request = ''): { identity: string; entries: MemoryEntry[] } {
    const identity = this.identity().trim().slice(0, this.config.memoryIdentityChars);
    const mine = this.current().filter((e) => reaches(e, projectId));
    let room = this.config.memoryContextChars;
    if (mine.reduce((n, e) => n + entrySize(e), 0) <= room) return this.told(identity, mine);
    const score = relevance(request, mine, { minChars: this.config.memoryMatchMinChars, prefixChars: this.config.memoryMatchPrefixChars });
    const kept = new Set<string>();
    for (const e of [...mine].sort((a, b) => score.get(b.id)! - score.get(a.id)!)) {
      if (entrySize(e) > room) continue;
      room -= entrySize(e);
      kept.add(e.id);
    }
    return this.told(identity, mine.filter((e) => kept.has(e.id)));
  }

  usage() { return readUsage(this.dir); }

  private told(identity: string, entries: MemoryEntry[]) {
    recordUse(this.dir, entries.map((e) => e.id));
    return { identity, entries };
  }

  // shortcut: shared words only, as forSession ranks them; add embeddings if the right entries are missed.
  search(query: string, limit: number, projectId: string): MemoryEntry[] {
    const all = this.current().filter((e) => reaches(e, projectId));
    const score = relevance(query, all, { minChars: this.config.memoryMatchMinChars, prefixChars: this.config.memoryMatchPrefixChars });
    return all.filter((e) => score.get(e.id)! > 0).sort((a, b) => score.get(b.id)! - score.get(a.id)!).slice(0, limit);
  }

  private read(id: string): MemoryEntry | null {
    const file = this.file(id);
    let raw: string;
    try { raw = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'); } catch { return null; }
    const head = HEAD.exec(raw);
    const fields = new Map((head?.[1] ?? '').split('\n').map((l) => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()] as const));
    const text = raw.slice(head?.[0].length ?? 0).trim();
    if (!text) return null;
    const kind = fields.get('kind');
    const why = fields.get('why');
    const alternative = fields.get('alternative');
    // The file system can stamp a write slightly ahead of this clock, which would make a new entry not yet valid.
    const createdAt = fields.get('created') || new Date(Math.min(fs.statSync(file).mtimeMs, Date.now())).toISOString();
    const found = readBasis(fields);
    const basis = found ? { basis: found } : {};
    return { id, kind: isKind(kind) ? kind : 'fact', text, ...(why ? { why } : {}), ...(alternative ? { alternative } : {}), projectId: fields.get('project') || null, createdAt, ...readProvenance(fields, createdAt), ...basis };
  }

  private require(id: string): MemoryEntry {
    const entry = ID.test(id) ? this.read(id) : null;
    if (!entry) throw new HttpError('No such memory.', 404);
    return entry;
  }

  private write(entry: MemoryEntry): void {
    fs.mkdirSync(path.join(this.dir, ENTRIES), { recursive: true });
    writeAtomic(this.file(entry.id), render(entry));
    this.changed();
  }

  private file(id: string): string { return path.join(this.dir, ENTRIES, `${id}.md`); }

  private text(v: unknown): string {
    const value = typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim() : '';
    if (!value) throw new HttpError('Write what to remember first.');
    if (value.length > this.config.memoryEntryChars) throw new HttpError(`Keep one memory under ${this.config.memoryEntryChars} characters; split longer notes.`);
    return value;
  }

  // Optional, one line each in the file's header; empty text clears it.
  private reason(input: { why?: unknown; alternative?: unknown }): Pick<MemoryEntry, 'why' | 'alternative'> {
    const out: Pick<MemoryEntry, 'why' | 'alternative'> = {};
    for (const key of ['why', 'alternative'] as const) {
      const v = input[key];
      if (v === undefined || v === null || v === '') continue;
      if (typeof v !== 'string') throw new HttpError(`${key} must be text.`);
      const value = line(v);
      if (value.length > this.config.memoryEntryChars) throw new HttpError(`Keep ${key} under ${this.config.memoryEntryChars} characters.`);
      if (value) out[key] = value;
    }
    return out;
  }

  private kind(v: unknown): MemoryKind {
    if (v === undefined) return 'fact';
    if (!isKind(v)) throw new HttpError(`kind must be one of ${MEMORY_KINDS.join(', ')}.`);
    return v;
  }
}
