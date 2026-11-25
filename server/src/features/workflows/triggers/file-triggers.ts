import { watch, type FSWatcher } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { Subscriber, Subscribers } from './subscribers.ts';

export interface FileTriggerDeps {
  subscribers: Subscribers;
  projectPath: (projectId: string) => string | null;
  ignoredNames: string[];
  debounceMs: number;
  batchMs: number;
  batchMax: number;
  // Whether a run of the workflow in the project was going at any moment since then: its own writes never start it again.
  ranSince: (workflowId: string, projectId: string, since: Date) => Promise<boolean>;
  // Whether git ignores the path (relative, forward slashes); false outside a repository.
  gitIgnored: (root: string, relative: string) => Promise<boolean>;
  warn: (line: string) => void;
  // Why file changes may not start runs in the project now (kill switch or no opt-in); null when they may.
  refused: (projectId: string) => string | null;
}

const slashed = (p: string) => p.split(path.sep).join('/');

// One recursive watcher per project some published workflow listens to; a burst of events for one file becomes one run.
export class FileTriggers {
  private readonly d: FileTriggerDeps;
  private readonly watchers = new Map<string, FSWatcher>();
  private readonly pending = new Map<string, { timer: NodeJS.Timeout; created: boolean; seen: Date }>();
  private readonly batches = new Map<string, { timer: NodeJS.Timeout; paths: Map<string, string>; first: Date }>();
  private readonly warned = new Set<string>();

  constructor(deps: FileTriggerDeps) { this.d = deps; }

  async sync(): Promise<void> {
    const wanted = new Map<string, string>();
    for (const s of await this.d.subscribers.of('trigger.file')) {
      const projectId = String(s.config.projectId);
      const root = this.d.projectPath(projectId);
      if (!root) continue;
      const off = this.d.refused(projectId);
      if (off) { if (!this.warned.has(projectId)) { this.warned.add(projectId); this.d.warn(`File triggers: ${root} is not watched: ${off}`); } continue; }
      this.warned.delete(projectId);
      wanted.set(projectId, root);
    }
    for (const [id, w] of this.watchers) if (!wanted.has(id)) { w.close(); this.watchers.delete(id); }
    for (const [projectId, root] of wanted) {
      if (this.watchers.has(projectId)) continue;
      try {
        const w = watch(root, { recursive: true }, (event, name) => { if (name) this.touched(projectId, root, slashed(String(name)), event === 'rename'); });
        w.on('error', (e) => this.d.warn(`File triggers: watching ${root} stopped: ${e.message}`));
        this.watchers.set(projectId, w);
      } catch (e) { this.d.warn(`File triggers: ${root} cannot be watched: ${(e as Error).message}`); }
    }
  }

  stop(): void {
    for (const w of this.watchers.values()) w.close();
    this.watchers.clear();
    for (const p of [...this.pending.values(), ...this.batches.values()]) clearTimeout(p.timer);
    this.pending.clear();
    this.batches.clear();
  }

  private touched(projectId: string, root: string, relative: string, rename: boolean): void {
    if (relative.split('/').some((seg) => this.d.ignoredNames.includes(seg))) return;
    const id = `${projectId}:${relative}`;
    const held = this.pending.get(id);
    if (held) clearTimeout(held.timer);
    const created = !!held?.created || rename;
    const seen = held?.seen ?? new Date();
    const timer = setTimeout(() => {
      this.pending.delete(id);
      void this.settle(projectId, root, relative, created, seen).catch((e: Error) => this.d.warn(`File triggers: ${e.message}`));
    }, this.d.debounceMs);
    timer.unref();
    this.pending.set(id, { timer, created, seen });
  }

  private async settle(projectId: string, root: string, relative: string, created: boolean, seen: Date): Promise<void> {
    const info = await stat(path.join(root, relative)).catch(() => null);
    if (!info?.isFile()) return;
    if (await this.d.gitIgnored(root, relative)) return;
    const kind = created ? 'created' : 'changed';
    for (const s of await this.d.subscribers.of('trigger.file')) {
      if (!this.matches(s, projectId, relative, kind)) continue;
      if (s.config.batch === true) { await this.collect(s.workflowId, projectId, relative, kind, seen); continue; }
      if (this.d.refused(projectId)) return;
      if (await this.d.ranSince(s.workflowId, projectId, seen)) continue;
      await this.d.subscribers.start(s.workflowId, { projectId, path: relative, kind }, `file:${projectId}:${relative}`, `file:${s.workflowId}:${projectId}:${relative}:${Math.round(info.mtimeMs)}`, undefined, undefined, projectId);
    }
  }

  // One run for a burst: started after batchMs with no new path, holding at most batchMax paths.
  private async collect(workflowId: string, projectId: string, relative: string, kind: string, seen: Date): Promise<void> {
    if (await this.d.ranSince(workflowId, projectId, seen)) return;
    const id = `${workflowId}:${projectId}`;
    const held = this.batches.get(id);
    if (held) clearTimeout(held.timer);
    const batch = held ?? { timer: undefined as unknown as NodeJS.Timeout, paths: new Map<string, string>(), first: seen };
    if (batch.paths.size < this.d.batchMax || batch.paths.has(relative)) batch.paths.set(relative, kind);
    batch.timer = setTimeout(() => {
      this.batches.delete(id);
      void this.fire(workflowId, projectId, batch).catch((e: Error) => this.d.warn(`File triggers: ${e.message}`));
    }, this.d.batchMs);
    batch.timer.unref();
    this.batches.set(id, batch);
  }

  private async fire(workflowId: string, projectId: string, batch: { paths: Map<string, string>; first: Date }): Promise<void> {
    if (this.d.refused(projectId) || await this.d.ranSince(workflowId, projectId, batch.first)) return;
    const paths = [...batch.paths.keys()];
    await this.d.subscribers.start(workflowId, { projectId, paths, kinds: paths.map((p) => batch.paths.get(p)) }, `file-batch:${projectId}`, `file-batch:${workflowId}:${projectId}:${batch.first.getTime()}`, undefined, undefined, projectId);
  }

  private matches(s: Subscriber, projectId: string, relative: string, kind: string): boolean {
    const c = s.config as { projectId: string; folder?: string; extensions?: string[]; on?: string };
    if (c.projectId !== projectId) return false;
    const folder = (c.folder ?? '').split('\\').join('/').replace(/^[./]+|\/+$/g, '');
    if (folder && !relative.startsWith(`${folder}/`)) return false;
    if (c.extensions?.length && !c.extensions.some((x) => relative.toLowerCase().endsWith(`.${x.replace(/^\./, '').toLowerCase()}`))) return false;
    return !c.on || c.on === 'any' || c.on === kind;
  }
}
