import type { Store } from '../../shared/store.ts';

const FILE = 'task-instructions.json';
type Table = Record<string, Record<string, string>>;

// The owner's words for a task live in ERZA's own data folder: PROMPT.md is writable by the agent, so it can never carry owner authority.
export class TaskInstructions {
  private readonly store: Store;
  constructor(store: Store) { this.store = store; }

  private table(): Table { return this.store.readJsonOrAside<Table>(FILE, {}); }

  get(projectId: string, ref: string): string { return this.table()[projectId]?.[ref] ?? ''; }

  set(projectId: string, ref: string, text: string): void {
    const t = this.table();
    const mine = { ...(t[projectId] ?? {}) };
    if (text) mine[ref] = text; else delete mine[ref];
    this.store.writeJson(FILE, { ...t, [projectId]: mine });
  }

  forgetProject(projectId: string): void {
    const { [projectId]: _gone, ...rest } = this.table();
    this.store.writeJson(FILE, rest);
  }
}
