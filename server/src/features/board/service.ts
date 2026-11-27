import type { BoardActor, BoardCard, CardAssignee, ProjectItem } from '../../../../contracts/board.ts';
import type { SessionStatus, SessionSummary } from '../../../../contracts/sessions.ts';
import type { Audit } from '../../shared/audit.ts';
import type { BoardConfig } from '../../shared/config/board.ts';
import type { DatabaseProviders } from '../../shared/infrastructure/database/index.ts';
import { PERSONAL_SCOPE } from '../access/index.ts';
import type { AppEvent } from '../events/index.ts';
import { ActivityStore, recordActivity } from './activity.ts';
import { CardStore } from './cards.ts';
import { BoardDb } from './db.ts';
import { Gates } from './gates.ts';
import { itemsOf } from './items.ts';
import { importLegacy, type LegacyBoards } from './import.ts';
import { ProposalStore } from './proposals.ts';
import { BoardReader } from './reader.ts';
import { RunStore } from './runs.ts';

export interface BoardDeps {
  config: BoardConfig;
  databases: DatabaseProviders;
  legacy: LegacyBoards;
  emit: (event: AppEvent) => void;
  on: (listener: (event: AppEvent) => void) => () => void;
  audit: Audit;
  active: (sessionId: string) => boolean;
  session: (sessionId: string) => SessionSummary | undefined;
  // The project record keeps the cards as saved items for the screens that read them; the board keeps it current.
  mirror: (projectId: string, items: ProjectItem[]) => void;
}

// A session's end moves its card by the rules the saved items always followed; it never writes done.
const NEXT: Partial<Record<SessionStatus, 'in_review' | 'todo' | 'blocked'>> = { completed: 'in_review', cancelled: 'todo', failed: 'blocked', limited: 'blocked', interrupted: 'blocked' };

export class Board {
  readonly db: BoardDb;
  readonly cards: CardStore;
  readonly activity: ActivityStore;
  readonly runs: RunStore;
  readonly reader: BoardReader;
  readonly gates: Gates;
  readonly proposals: ProposalStore;
  private readonly d: BoardDeps;
  private readonly settling = new Set<Promise<void>>();

  constructor(d: BoardDeps) {
    this.d = d;
    this.db = new BoardDb(d.databases, async (db) => {
      const refused = await importLegacy(db, d.legacy, d.config, PERSONAL_SCOPE, (projectId, cards) => {
        if (cards) d.audit({ actor: 'app', area: 'board', action: 'board imported', projectId, detail: `${cards} cards`, outcome: 'imported' });
      });
      for (const { id } of d.legacy.projects()) if (!refused.has(id)) d.mirror(id, await itemsOf(db, id));
      return refused;
    });
    this.cards = new CardStore({
      db: this.db, cfg: d.config, active: d.active,
      changed: (card, by, entered) => this.announce(card.projectId, card.id, card.status, by, entered),
      removed: (projectId, cardId) => this.announce(projectId, cardId, 'removed'),
    });
    this.activity = new ActivityStore(this.db);
    this.runs = new RunStore(this.db);
    this.reader = new BoardReader(this.db);
    this.gates = new Gates(this.db);
    this.proposals = new ProposalStore(this.db, d.config, PERSONAL_SCOPE, (projectId) => d.emit({ name: 'inbox-changed', projectId }));
    // A store nobody ever wrote is not created just to find it empty; a file with items to move, or a store already there, opens at start.
    if (d.databases.exists() || d.legacy.projects().some((p) => p.items.length)) void this.db.open().catch((e: Error) => console.warn(`The board store could not be opened: ${e.message}`));
    d.on((e) => { if (e.name === 'project-removed') void this.forget(e.projectId).catch(() => {}); });
  }

  async announce(projectId: string, cardId: string, status: BoardCard['status'] | 'removed', by: BoardActor['kind'] = 'app', entered = false): Promise<void> {
    this.d.mirror(projectId, await this.reader.items(projectId));
    this.d.emit({ name: 'board-card-changed', projectId, cardId, status, by, entered });
    this.d.emit({ name: 'inbox-changed', projectId });
  }

  // A session was started on a card: it is linked, and the card is in progress.
  async attach(projectId: string, cardId: string, sessionId: string, assignee: CardAssignee | null): Promise<BoardCard> {
    return this.cards.attach(PERSONAL_SCOPE, projectId, cardId, { sessionId, assignee, startedAt: new Date().toISOString() });
  }

  // sweep: a session that settled before this start, so a run already closed is left as it was.
  settled(sessionId: string, status: SessionStatus, sweep = false): Promise<void> {
    const run = this.moveCard(sessionId, status, sweep);
    this.settling.add(run);
    const done = () => { this.settling.delete(run); };
    run.then(done, done);
    return run;
  }

  // Resolves once every card move a session's end started has landed.
  async idle(): Promise<void> { await Promise.allSettled([...this.settling]); }

  private async moveCard(sessionId: string, status: SessionStatus, sweep: boolean): Promise<void> {
    if (!this.d.databases.exists()) return;
    const found = await this.runs.cardOf(sessionId);
    if (!found) return;
    const summary = this.d.session(sessionId);
    await this.runs.settle(sessionId, { endedAt: new Date().toISOString(), outcome: status, costUsd: summary?.costUsd ?? null, filesWritten: summary?.filesWritten ?? 0 }, sweep);
    if (!found.latest) return;
    const card = await this.cards.get(PERSONAL_SCOPE, found.projectId, found.cardId);
    const next = NEXT[status];
    if (!card || card.status !== 'in_progress' || !next) return;
    await this.cards.settle(PERSONAL_SCOPE, found.projectId, found.cardId, next, next === 'blocked' ? status : null, 'in_progress');
    await recordActivity(await this.db.open(), found.cardId, { kind: 'app' }, 'run', null, { outcome: status });
    if (next === 'in_review') await this.gates.build(found.projectId, found.cardId).catch(() => {});
  }

  async forget(projectId: string): Promise<void> {
    const db = await this.db.open();
    await db.transaction(async (tx) => {
      await tx.run('UPDATE board_card SET parent_id = NULL WHERE project_id = $1', [projectId]);
      await tx.run('DELETE FROM board_card WHERE project_id = $1', [projectId]);
      await tx.run('DELETE FROM board_counter WHERE project_id = $1', [projectId]);
      await tx.run('DELETE FROM board_import WHERE project_id = $1', [projectId]);
      await tx.run('DELETE FROM board_kit_removed WHERE project_id = $1', [projectId]);
      await tx.run('DELETE FROM board_proposal WHERE project_id = $1', [projectId]);
      await tx.run('DELETE FROM board_agent_fit WHERE project_id = $1', [projectId]);
    });
  }
}
