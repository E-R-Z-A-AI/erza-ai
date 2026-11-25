import { createHash } from 'node:crypto';
import fs from 'node:fs';
import type { DatabaseProviders } from '../../shared/infrastructure/database/index.ts';
import { SerialQueue } from '../../shared/serial-queue.ts';
import type { AppEvent } from '../events/index.ts';
import { projectNode, type ModelLinkKind } from './types.ts';
import { extractMemory, extractProject, extractSession, type ExtractLimits, type MemoryRef, type ProjectRef } from './extract/project.ts';
import { GraphRepository } from './repository.ts';

export interface GraphSettings extends ExtractLimits { graph: boolean; graphStartDelayMs: number; queueJobTimeoutMs?: number }
interface Deps {
  settings: GraphSettings;
  databases: DatabaseProviders;
  projects: () => ProjectRef[];
  project: (id: string) => ProjectRef | undefined;
  // A finished session's title, time and the paths it wrote, relative to its project.
  session: (id: string) => { id: string; projectId: string; title: string; at: string; written: string[] } | undefined;
  // Current memory entries the graph may hold: none while memory is paused, none of a project left out of it.
  memories?: { list: () => MemoryRef[]; titleChars: number };
  on: (listener: (event: AppEvent) => void) => () => void;
  warn: (message: string) => void;
}

// Builds the graph from events and at startup, one job at a time; no request ever waits on it.
export class GraphService {
  private readonly deps: Deps;
  private repo: Promise<GraphRepository> | null = null;
  private readonly queue: SerialQueue;
  private timer: NodeJS.Timeout | null = null;
  private off: (() => void) | null = null;
  private memoryHash: string | null = null;

  constructor(deps: Deps) {
    this.deps = deps;
    this.queue = new SerialQueue({ dedupe: 'tail', timeoutMs: deps.settings.queueJobTimeoutMs, onError: (what, e) => deps.warn(`The graph could not ${what}: ${e.message}`) });
  }

  repository(): Promise<GraphRepository> {
    this.repo ??= GraphRepository.open(this.deps.databases);
    this.repo.catch(() => { this.repo = null; });
    return this.repo;
  }

  start(): void {
    if (!this.deps.settings.graph || this.off) return;
    this.off = this.deps.on((e) => {
      if (e.name === 'project-added' || e.name === 'index-synced' || e.name === 'git-head-moved') this.enqueue(`extract ${e.projectId}`, () => this.extract(e.projectId));
      else if (e.name === 'project-removed') this.enqueue(`remove ${e.projectId}`, async () => (await this.repository()).removeProject(e.projectId));
      else if (e.name === 'session-settled') this.enqueue(`session ${e.sessionId}`, () => this.session(e.sessionId));
      else if (e.name === 'memory-changed') this.enqueue('memory', () => this.memory());
    });
    this.timer = setTimeout(() => { for (const p of this.deps.projects()) this.enqueue(`reconcile ${p.id}`, () => this.extract(p.id)); this.enqueue('memory', () => this.memory()); }, this.deps.settings.graphStartDelayMs);
    this.timer.unref();
  }

  stop(): void { this.off?.(); this.off = null; if (this.timer) clearTimeout(this.timer); }

  // Resolves when every queued job has run; for tests and shutdown.
  idle(): Promise<void> { return this.queue.idle(); }

  private enqueue(what: string, job: () => Promise<unknown>): void { this.queue.add(what, job); }

  // Rows written; 0 when nothing the graph reads changed since the last extraction.
  async extract(projectId: string): Promise<number> {
    const project = this.deps.project(projectId);
    if (!project || !fs.existsSync(project.path)) return 0;
    const { graph, inputs } = extractProject(project, this.deps.settings);
    return (await this.repository()).replaceProject(project.id, graph, createHash('sha256').update(inputs).digest('hex'));
  }

  // What the code extractors found for a project, as lines; null before the first extraction. Model-made links are left out so a summary never feeds on itself.
  async digest(projectId: string, limit: number): Promise<string | null> {
    const repo = await this.repository();
    if (!(await repo.extractedAt(projectId))) return null;
    const lines = (await repo.neighbours(projectNode(projectId), limit, [projectId])).filter((r) => r.edge.source === 'code').map((r) => `${r.edge.kind}: ${r.node.label}`);
    return lines.length ? lines.join('\n') : null;
  }

  // Rewritten only when the titles, kinds or places of the entries changed since the last write.
  async memory(): Promise<boolean> {
    if (!this.deps.memories) return false;
    const graph = extractMemory(this.deps.memories.list(), this.deps.memories.titleChars);
    const hash = createHash('sha256').update(JSON.stringify(graph)).digest('hex');
    if (hash === this.memoryHash) return false;
    await (await this.repository()).replaceMemory(graph);
    this.memoryHash = hash;
    return true;
  }

  async putModelSummary(projectId: string, label: string, conf: number): Promise<void> { await (await this.repository()).putModelSummary(projectId, label, conf); }

  async putSessionDigest(projectId: string, day: string, label: string, conf: number, keepFrom: string): Promise<void> { await (await this.repository()).putSessionDigest(projectId, day, label, conf, keepFrom); }

  async putModelLinks(projectId: string, links: { to: string; kind: ModelLinkKind; conf: number }[]): Promise<void> { await (await this.repository()).putModelLinks(projectId, links); }

  // The model summary of each project that has one.
  async summaries(projectIds: string[]): Promise<Map<string, string>> {
    const nodes = await (await this.repository()).nodes(projectIds.map((id) => `summary:${id}`));
    return new Map(nodes.flatMap((n) => (n.projectId ? [[n.projectId, n.label] as const] : [])));
  }

  async session(sessionId: string): Promise<void> {
    const s = this.deps.session(sessionId);
    if (!s || !this.deps.project(s.projectId)) return;
    await (await this.repository()).putSession(s.projectId, extractSession(s, s.written));
  }
}
