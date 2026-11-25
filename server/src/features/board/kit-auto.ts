import type { BoardConfig } from '../../shared/config/board.ts';
import type { Scope } from '../access/index.ts';
import { KitImport, scopeOf, scopeTitle } from './kit-import.ts';
import { linkedRefs, removedRefs, type KitSource } from './kit.ts';
import type { Board } from './service.ts';

const APP = { kind: 'app' } as const;

export interface KitAutoDeps {
  board: Board;
  scope: Scope;
  config: BoardConfig;
  kit: KitSource;
  imports: KitImport;
  // Changes when anything in the project folder changes; null when the folder is not watched.
  generation: (projectId: string) => number | null;
}

// New kit tasks become cards once per change to the project folder, never again for a task whose card the person removed.
export class KitAuto {
  private readonly d: KitAutoDeps;
  private readonly seen = new Map<string, { generation: number | null; at: number }>();
  private readonly running = new Map<string, Promise<void>>();
  constructor(d: KitAutoDeps) { this.d = d; }

  private fresh(projectId: string): boolean {
    const now = Date.now();
    const generation = this.d.generation(projectId);
    const last = this.seen.get(projectId);
    if (last && (generation === null ? now - last.at < this.d.config.boardKitAutoMs : generation === last.generation)) return false;
    this.seen.set(projectId, { generation, at: now });
    return true;
  }

  sync(projectId: string): Promise<void> {
    if (!this.d.config.boardKitAuto || !this.fresh(projectId)) return this.running.get(projectId) ?? Promise.resolve();
    const run = this.run(projectId).catch(() => {}).finally(() => this.running.delete(projectId));
    this.running.set(projectId, run);
    return run;
  }

  private async run(projectId: string): Promise<void> {
    const { board, kit, imports, scope: owner } = this.d;
    const db = await board.db.open();
    const skip = new Set([...await linkedRefs(db, projectId), ...await removedRefs(db, projectId)]);
    const tasks = kit.list(projectId).filter((t) => !skip.has(t.ref));
    const scopes = new Map<string, typeof tasks>();
    for (const t of tasks) scopes.set(scopeOf(t.ref), [...scopes.get(scopeOf(t.ref)) ?? [], t]);
    for (const [scope, list] of scopes) {
      const made = await imports.add(owner, projectId, list, scopeTitle(scope, list[0].contract), APP);
      for (const card of [made.parent!, ...made.cards]) await board.announce(projectId, card.id, card.status);
    }
  }
}
