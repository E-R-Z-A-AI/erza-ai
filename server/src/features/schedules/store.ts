import { randomUUID } from 'node:crypto';
import type { Schedule, ScheduleRun } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import type { Store } from '../../shared/store.ts';
import { machineZone, zoneProblem } from './zone.ts';

const FILE = 'schedules.json';

// lastDueAt: the latest slot already dealt with (run, missed or skipped); slots after it are still owed.
// active: the run under way (sessionId null for a job), kept on disk so a run cut short by a restart is still logged. trial:
// the trust key of a manual run, which earns trust if it passes and the schedule has not changed meanwhile. active.retry:
// the run is that try after a transient failure; retry: a try still owed, and when.
export interface StoredSchedule extends Schedule {
  lastDueAt: string | null; active: { sessionId: string | null; startedAt: string; trial?: string; retry?: Retry; event?: string } | null; runs: ScheduleRun[];
  retry?: (Retry & { at: string }) | null;
  lastResultHash?: string;
}
// attempt: 1 for the first try after the failed run.
export interface Retry { attempt: number; reason: string }

export type ScheduleFields = Pick<Schedule, 'projectId' | 'title' | 'prompt' | 'providerId' | 'mode' | 'cadence' | 'enabled' | 'connections' | 'ceiling' | 'timeZone' | 'job' | 'event' | 'workflowId' | 'onlyChanges' | 'executor'>;

export class ScheduleStore {
  private readonly store: Store;
  private readonly config: Config;
  private items: StoredSchedule[];
  readonly recovered: string | null;

  constructor(config: Config, store: Store) {
    this.config = config;
    this.store = store;
    let recovered: string | null = null;
    try {
      const items = store.readJson<{ schedules?: unknown }>(FILE, { schedules: [] }).schedules;
      if (!Array.isArray(items)) throw new Error('not a list');
      this.items = items as StoredSchedule[];
      // Schedules from before trust existed: no connections, and off until a manual run passes.
      for (const s of this.items) { s.connections ??= []; s.trust ??= null; if (!s.trust) s.enabled = false; }
      // Schedules from before time zones ran on the machine's clock; so does one whose zone this machine no longer knows.
      const unzoned = this.items.filter((s) => !s.timeZone || zoneProblem(s.timeZone));
      for (const s of unzoned) s.timeZone = machineZone();
      if (unzoned.length) this.save();
    } catch {
      recovered = store.quarantine(FILE);
      this.items = [];
    }
    this.recovered = recovered;
  }

  list(): StoredSchedule[] { return this.items; }

  get(id: string): StoredSchedule | undefined { return this.items.find((s) => s.id === id); }

  require(id: string): StoredSchedule {
    const s = this.get(id);
    if (!s) throw new HttpError('No such schedule.', 404);
    return s;
  }

  add(fields: ScheduleFields): StoredSchedule {
    const now = new Date().toISOString();
    const s: StoredSchedule = { id: randomUUID(), ...fields, createdAt: now, consecutiveFailures: 0, trust: null, lastDueAt: null, active: null, runs: [] };
    this.items.push(s);
    this.save();
    return s;
  }

  update(id: string, patch: Partial<StoredSchedule>): StoredSchedule {
    const s = this.require(id);
    Object.assign(s, patch);
    this.save();
    return s;
  }

  remove(id: string): void {
    this.require(id);
    this.items = this.items.filter((s) => s.id !== id);
    this.save();
  }

  removeProject(projectId: string): StoredSchedule[] {
    const gone = this.items.filter((s) => s.projectId === projectId);
    if (!gone.length) return gone;
    this.items = this.items.filter((s) => s.projectId !== projectId);
    this.save();
    return gone;
  }

  removeWorkflow(workflowId: string): StoredSchedule[] {
    const gone = this.items.filter((s) => s.workflowId === workflowId);
    if (!gone.length) return gone;
    this.items = this.items.filter((s) => s.workflowId !== workflowId);
    this.save();
    return gone;
  }

  log(id: string, run: ScheduleRun, patch: Partial<StoredSchedule> = {}): void {
    const s = this.get(id);
    if (!s) return;
    s.runs = [run, ...s.runs].slice(0, this.config.scheduleRunHistory);
    this.update(id, patch);
  }

  private save(): void { this.store.writeJson(FILE, { schedules: this.items }); }
}
