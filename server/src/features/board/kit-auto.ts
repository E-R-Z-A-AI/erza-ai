import type { Audit } from '../../shared/audit.ts';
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
  audit: Audit;
  imports: KitImport;
  // Changes when anything in the project folder changes; null when the folder is not watched.
  generation: (projectId: string) => number | null;
}

// New kit tasks become cards once per change to the project folder, never again for a task whose card the person removed.
export class KitAuto {
  private readonly d: KitAutoDeps;
  private readonly seen = new Map<string, { generation: number | null; at: number }>();
  private readonly running = new Map<string, Promise<void>>();
  private readonly failed = new Map<string, string>();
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
    const run = this.run(projectId).then(() => { this.failed.delete(projectId); }, (e: unknown) => this.fail(projectId, e)).finally(() => this.running.delete(projectId));
    this.running.set(projectId, run);
    return run;
  }

  // For a caller that just changed the folder itself and cannot wait for the watcher's generation to move.
  refresh(projectId: string): Promise<void> { this.seen.delete(projectId); return this.sync(projectId); }

  problem(projectId: string): string | undefined { return this.failed.get(projectId); }

  private fail(projectId: string, e: unknown): void {
    const why = e instanceof Error ? e.message : String(e);
    this.failed.set(projectId, `New kit tasks were not turned into cards: ${why}`);
    this.d.audit({ actor: 'app', area: 'board', action: 'kit import failed', projectId, detail: why, outcome: 'failed' });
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
      for (const card of [made.parent, ...made.cards]) if (card) await board.announce(projectId, card.id, card.status);
      if (made.cards.length) this.d.audit({ actor: 'app', area: 'board', action: 'kit tasks imported', projectId, detail: `${made.cards.length} cards for ${scope}`, outcome: 'imported' });
    }
  }
}
