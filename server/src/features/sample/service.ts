import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SampleState } from '../../../../contracts/api.ts';
import { PERSONAL_SCOPE, localOwner } from '../access/index.ts';
import type { Board } from '../board/index.ts';
import type { InboxNotes } from '../inbox/index.ts';
import { canonicalFolder, folderName, type ProjectRegistry } from '../projects/index.ts';
import type { SessionManager } from '../sessions/index.ts';
import type { RunStore, WorkflowStore } from '../workflows/index.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import type { Store } from '../../shared/store.ts';
import { DONE_CARD, SAMPLE_CARDS, SAMPLE_NOTE, SAMPLE_STEPS, SAMPLE_WORKFLOW } from './definitions.ts';
import { recordedSessions } from './records.ts';
import { ownsFolder, writeRepo } from './repo.ts';

const FILE = 'sample.json';

interface Manifest { id: string; folder: string; projectId: string | null; sessionIds: string[]; workflowIds: string[]; noteIds: string[]; countInTotals: boolean; createdAt: string }

export interface SampleDeps {
  config: Config;
  store: Store;
  registry: ProjectRegistry;
  sessions: Pick<SessionManager, 'addRecorded' | 'get' | 'remove' | 'activeCount'>;
  board: Pick<Board, 'cards'>;
  workflows: Pick<WorkflowStore, 'ensurePublished' | 'setActive'>;
  runs: Pick<RunStore, 'database'>;
  removeWorkflow: (id: string) => Promise<unknown>;
  notes: Pick<InboxNotes, 'add' | 'remove'>;
  home: () => string;
  forgetProject: (id: string) => void;
  announce: (projectId: string) => void;
  audit: Audit;
}

export class SampleWorkspace {
  private readonly d: SampleDeps;
  constructor(deps: SampleDeps) { this.d = deps; }

  private read(): Manifest | null { return this.d.store.readJson<Manifest | null>(FILE, null); }

  state(): SampleState {
    const m = this.read();
    return { present: !!m, projectId: m?.projectId ?? null, sessionIds: m?.sessionIds ?? [], workflowIds: m?.workflowIds ?? [], noteIds: m?.noteIds ?? [], countInTotals: m?.countInTotals ?? false, createdAt: m?.createdAt ?? null };
  }

  counts(item: { sample?: true }): boolean { return !item.sample || this.read()?.countInTotals === true; }

  setCounted(on: boolean): SampleState {
    const m = this.read();
    if (!m) throw new HttpError('The sample project is not added.', 404);
    this.d.store.writeJson(FILE, { ...m, countInTotals: on });
    return this.state();
  }

  async add(): Promise<SampleState> {
    if (this.read()) throw new HttpError('The sample project is already added.', 409);
    const home = this.d.home();
    const base = folderName(this.d.config.sampleFolder, this.d.config.projectFolderChars);
    let folder = path.join(home, base);
    fs.mkdirSync(home, { recursive: true });
    for (let n = 2; fs.existsSync(folder); n++) folder = path.join(home, `${base}-${n}`);
    fs.mkdirSync(folder);
    const manifest: Manifest = { id: randomUUID(), folder, projectId: null, sessionIds: [], workflowIds: [], noteIds: [], countInTotals: false, createdAt: new Date().toISOString() };
    const keep = () => this.d.store.writeJson(FILE, manifest);
    keep();
    try {
      writeRepo(folder, manifest.id);
      const project = this.d.registry.add(canonicalFolder(folder), { name: this.d.config.sampleName, kind: 'software', description: 'Sample data: nothing here is a real project.' });
      this.d.registry.markSample(project.id);
      manifest.projectId = project.id;
      keep();
      for (const record of recordedSessions(project)) { this.d.sessions.addRecorded(record); manifest.sessionIds.push(record.id); }
      keep();
      for (const card of SAMPLE_CARDS) {
        const made = await this.d.board.cards.create(PERSONAL_SCOPE, project.id, card, { kind: 'app' });
        if (card.title === DONE_CARD) await this.d.board.cards.markDone(PERSONAL_SCOPE, project.id, made.id, { kind: 'person' });
      }
      manifest.workflowIds.push(await this.addWorkflow(manifest.id, project.id));
      keep();
      manifest.noteIds.push(this.d.notes.add(SAMPLE_NOTE, true));
      keep();
    } catch (e) {
      await this.remove().catch(() => {});
      throw e;
    }
    this.d.announce(manifest.projectId!);
    this.d.audit({ actor: 'person', area: 'projects', action: 'sample project added', projectId: manifest.projectId ?? undefined, outcome: 'added' });
    return this.state();
  }

  async remove(): Promise<SampleState> {
    const m = this.read();
    if (!m) return this.state();
    if (m.projectId && this.d.sessions.activeCount(m.projectId) > 0) throw new HttpError('Cancel the running sessions of the sample project first.', 409);
    for (const id of m.sessionIds) if (this.d.sessions.get(id)?.sample) this.d.sessions.remove(id);
    for (const id of m.workflowIds) await this.d.removeWorkflow(id).catch(() => {});
    for (const id of m.noteIds) this.d.notes.remove(id);
    if (m.projectId && this.d.registry.get(m.projectId)?.sample) {
      this.d.registry.remove(m.projectId);
      this.d.forgetProject(m.projectId);
    }
    if (ownsFolder(m.folder, m.id) && this.safeToDelete(m.folder)) fs.rmSync(m.folder, { recursive: true, force: true, maxRetries: 3 });
    this.d.store.removeJson(FILE);
    this.d.audit({ actor: 'person', area: 'projects', action: 'sample project removed', outcome: 'removed' });
    return this.state();
  }

  private safeToDelete(folder: string): boolean {
    try {
      if (fs.lstatSync(folder).isSymbolicLink()) return false;
      return path.dirname(fs.realpathSync(folder)) === fs.realpathSync(this.d.home());
    } catch { return false; }
  }

  private async addWorkflow(id: string, projectId: string): Promise<string> {
    const workflowId = `sample-${id}`;
    await this.d.workflows.ensurePublished(workflowId, 'Sample: order digest', PERSONAL_SCOPE, localOwner().id, SAMPLE_WORKFLOW);
    await this.d.workflows.setActive(workflowId, false);
    const db = await this.d.runs.database();
    const { versionId } = (await db.query<{ versionId: string }>('SELECT published_version_id AS "versionId" FROM workflow WHERE id = $1', [workflowId]))[0];
    const runId = randomUUID();
    const t = Date.now() - 3_600_000;
    const at = (n: number) => new Date(t + n * 1000).toISOString();
    await db.run('INSERT INTO run (id, workflow_id, version_id, adapter, scope_kind, scope_id, run_as, project_id, trigger_ref, state, input, vars, output, last_seq, started_at, finished_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)',
      [runId, workflowId, versionId, 'own', PERSONAL_SCOPE.kind, PERSONAL_SCOPE.id, localOwner().id, projectId, JSON.stringify({ kind: 'manual', id: null }), 'finished', '{}', '{}', 'null', SAMPLE_STEPS.length * 2 + 2, at(0), at(2)]);
    for (const [i, nodeId] of SAMPLE_STEPS.entries()) await db.run('INSERT INTO run_step (run_id, visit, attempt, node_id, state, ms, started_at) VALUES ($1, $6, 1, $2, $3, $4, $5)', [runId, nodeId, 'done', 20, at(i), i + 1]);
    const events = [{ kind: 'run-started' }, ...SAMPLE_STEPS.flatMap((nodeId) => [{ kind: 'node-started', nodeId }, { kind: 'node-finished', nodeId, costUsd: null, ms: 20 }]), { kind: 'run-finished', output: null }];
    for (const [i, event] of events.entries()) await db.run('INSERT INTO run_event (run_id, seq, at, event) VALUES ($1, $2, $3, $4)', [runId, i + 1, at(i), JSON.stringify(event)]);
    return workflowId;
  }
}
