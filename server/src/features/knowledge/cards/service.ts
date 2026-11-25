import fs from 'node:fs';
import path from 'node:path';
import type { CardFieldMeta, CardFieldName, CardLive, ProjectCard, ProjectCardSummary } from '../../../../../contracts/api.ts';
import type { Config } from '../../../shared/config.ts';
import type { Store } from '../../../shared/store.ts';
import { documentLinks } from './links.ts';
import { foldText } from '../../../shared/text.ts';
import { readGitState } from '../../projects/index.ts';
import type { KnowledgeSearch, SearchProject } from '../search/service.ts';
import { distinctiveTerms, entryFiles, firstParagraph, readCapped, readManifests, titleOf } from './read.ts';

type Base = Omit<ProjectCard, 'suggestedAliases'> & { suggestions: string[]; key: string };
// Raised when what a card reads changes, so cards saved by an older version are rebuilt once.
const CARD_FORMAT = 2;

const README = /^readme(\.(md|markdown|txt))?$/i;
const AGENTS = /^agents\.md$/i;

export type CardLiveSource = (projectId: string) => Omit<CardLive, 'readAt' | 'branch' | 'changedFiles'>;

const SAFE_ID = /^[\w-]+$/;

// Built from the project itself, no model. Rebuilt when the index re-syncs or the git head moves; kept on disk between restarts.
export class ProjectCards {
  private readonly config: Config;
  private readonly search: KnowledgeSearch;
  private readonly store: Store | null;
  private readonly held = new Map<string, Base>();
  private live: CardLiveSource | null = null;

  constructor(config: Config, search: KnowledgeSearch, store: Store | null = null) {
    this.config = config;
    this.search = search;
    this.store = store;
  }

  setLive(source: CardLiveSource): void { this.live = source; }

  async card(project: SearchProject & { name: string; aliases?: string[] }): Promise<ProjectCard> {
    const git = await readGitState(this.config, project.path).catch(() => null);
    const head = git?.head ?? null;
    const indexedAt = this.search.state(project.id).indexedAt;
    const key = `${CARD_FORMAT}|${head?.hash ?? ''}|${indexedAt ?? ''}|${project.path}`;
    let base = this.held.get(project.id) ?? this.load(project.id);
    if (!base || base.key !== key) {
      base = this.build(project, key, head, indexedAt);
      this.save(base);
    }
    this.held.set(project.id, base);
    const { suggestions, key: _k, ...card } = base;
    const live = this.live ? { ...this.live(project.id), readAt: new Date().toISOString(), branch: git?.branch ?? null, changedFiles: git?.changedFiles ?? null } : undefined;
    return { ...card, name: project.name, suggestedAliases: this.suggest(suggestions, project), ...(live ? { live } : {}) };
  }

  // The last card built, without git or the index: for a list read on every request, where a card() per project is too slow.
  // A project with no card yet gets one built in the background, for the next request.
  saved(project: SearchProject & { name: string; aliases?: string[] }): Pick<ProjectCard, 'about' | 'technologies' | 'terms' | 'entryFiles' | 'lastWork'> | null {
    const base = this.held.get(project.id) ?? this.load(project.id);
    if (!base || !base.key.startsWith(`${CARD_FORMAT}|`)) { void this.card(project).catch(() => {}); return null; }
    this.held.set(project.id, base);
    return { about: base.about, technologies: base.technologies, terms: base.terms, entryFiles: base.entryFiles, lastWork: base.lastWork };
  }

  private file(projectId: string): string | null { return SAFE_ID.test(projectId) ? `cards/${projectId}.json` : null; }

  // A card written by an older version lacks the stamp, so it is rebuilt rather than trusted.
  private load(projectId: string): Base | undefined {
    const file = this.file(projectId);
    if (!this.store || !file) return undefined;
    try { const b = this.store.readJson<Base | null>(file, null); return b?.stamp ? b : undefined; } catch { return undefined; }
  }

  private save(base: Base): void {
    const file = this.file(base.projectId);
    if (!this.store || !file) return;
    try { this.store.writeJson(file, base); } catch { /* the card still works from memory */ }
  }

  // The last built card, for callers that cannot wait; null until the project has been built once.
  peek(projectId: string): ProjectCardSummary | null {
    const b = this.held.get(projectId);
    return b ? { about: b.about, technologies: b.technologies, entryFiles: b.entryFiles, terms: b.terms, lastWork: b.lastWork } : null;
  }

  forget(projectId: string): void {
    this.held.delete(projectId);
    const file = this.file(projectId);
    if (this.store && file) this.store.removeJson(file);
  }

  private suggest(names: string[], project: { name: string; aliases?: string[] }): string[] {
    const taken = new Set([project.name, ...(project.aliases ?? [])].map(foldText));
    return names.filter((n) => !taken.has(foldText(n))).slice(0, this.config.knowledgeCardList);
  }

  private build(project: SearchProject & { name: string }, key: string, head: { hash: string; subject: string; date: string } | null, indexedAt: string | null): Base {
    const c = this.config;
    let top: fs.Dirent[] = [];
    try { top = fs.readdirSync(project.path, { withFileTypes: true }); } catch { /* folder gone: an empty card */ }
    const files = top.filter((e) => e.isFile());
    const read = (re: RegExp) => { const f = files.find((e) => re.test(e.name)); return f ? readCapped(path.join(project.path, f.name), c.knowledgeCardReadBytes) : null; };
    const readme = read(README);
    const agents = read(AGENTS);
    const about = [readme, agents].map((t) => (t ? firstParagraph(t, c.knowledgeCardAboutChars) : '')).find(Boolean) ?? '';
    const manifest = readManifests(project.path, c.knowledgeCardReadBytes, c.knowledgeCardList);
    const indexed = this.search.indexedFiles(project.id);
    const names = indexed.length ? indexed.map((f) => f.path) : top.filter((e) => !e.name.startsWith('.') && e.name !== 'node_modules').map((e) => e.name);
    const terms = distinctiveTerms(names, { max: c.knowledgeCardList, minLength: c.knowledgeCardTermChars, commonShare: c.knowledgeCardTermCommon, minCount: indexed.length ? 2 : 1 });
    const title = readme ? titleOf(readme) : null;
    const suggestions = [...new Set([title, ...manifest.names, path.basename(project.path)].filter((n): n is string => !!n && n.length <= c.projectAliasChars))];
    const builtAt = new Date().toISOString();
    const entries = entryFiles(project.path, indexed.length ? indexed.map((f) => f.path) : null, c.knowledgeCardList);
    const readmeName = files.find((e) => README.test(e.name))?.name;
    const agentsName = files.find((e) => AGENTS.test(e.name))?.name;
    const fields: Partial<Record<CardFieldName, CardFieldMeta>> = {
      ...(about ? { about: { source: (readme && firstParagraph(readme, c.knowledgeCardAboutChars) ? readmeName : agentsName) ?? 'README', kind: 'stated' as const, class: 'slow' as const } } : {}),
      technologies: { source: 'manifests', kind: 'evidence', class: 'slow' },
      entryFiles: { source: indexed.length ? 'index' : 'folder', kind: 'evidence', class: 'slow' },
      terms: { source: indexed.length ? 'index' : 'folder', kind: 'evidence', class: 'slow' },
      lastWork: { source: head?.date ? 'git' : 'file dates', kind: 'evidence', class: 'live' },
    };
    const links = [
      ...entries.map((target) => ({ kind: 'entry-file' as const, from: 'folder', target, broken: false })),
      ...(readmeName ? documentLinks(project.path, readmeName, readme, c.knowledgeCardList) : []),
      ...(agentsName ? documentLinks(project.path, agentsName, agents, c.knowledgeCardList) : []),
    ];
    return {
      projectId: project.id, name: project.name, about, key, suggestions,
      technologies: manifest.technologies.slice(0, c.knowledgeCardList),
      entryFiles: entries,
      terms, lastWork: head?.date ? { at: head.date, what: head.subject } : this.newest(project.path, top, indexed), builtAt,
      stamp: { head: head?.hash ?? null, indexedAt, builtAt }, fields, links,
    };
  }

  private newest(root: string, top: fs.Dirent[], indexed: { path: string; modifiedAt: string }[]): ProjectCard['lastWork'] {
    if (indexed.length) { const n = indexed.reduce((a, b) => (b.modifiedAt > a.modifiedAt ? b : a)); return { at: n.modifiedAt, what: n.path }; }
    let best: { at: string; what: string } | null = null;
    for (const e of top) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      try {
        const at = fs.statSync(path.join(root, e.name)).mtime.toISOString();
        if (!best || at > best.at) best = { at, what: e.name };
      } catch { /* vanished while reading */ }
    }
    return best;
  }
}
