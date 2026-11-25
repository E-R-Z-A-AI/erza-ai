import type { IsolatedWorktree } from '../../../../contracts/api.ts';
import type { Store } from '../../shared/store.ts';

const FILE = 'isolation.json';

export class IsolationRecords {
  private readonly store: Store;
  private list: IsolatedWorktree[];

  constructor(store: Store) {
    this.store = store;
    let raw: unknown = null;
    try { raw = store.readJson<unknown>(FILE, null); } catch { store.quarantine(FILE); }
    const held = (raw as { worktrees?: unknown } | null)?.worktrees;
    this.list = Array.isArray(held) ? (held as IsolatedWorktree[]).filter((w) => typeof w?.sessionId === 'string' && typeof w.path === 'string' && typeof w.repo === 'string') : [];
  }

  all(): IsolatedWorktree[] { return [...this.list]; }

  get(sessionId: string): IsolatedWorktree | undefined { return this.list.find((w) => w.sessionId === sessionId); }

  put(record: IsolatedWorktree): void {
    this.list = [...this.list.filter((w) => w.sessionId !== record.sessionId), record];
    this.save();
  }

  drop(sessionId: string): void {
    this.list = this.list.filter((w) => w.sessionId !== sessionId);
    this.save();
  }

  private save(): void { this.store.writeJson(FILE, { worktrees: this.list }); }
}
