import type { BoardCard } from '../../../../../contracts/board.ts';
import type { Audit } from '../../../shared/audit.ts';
import { redactSecrets } from '../../../shared/redact.ts';
import type { Database } from '../../../shared/infrastructure/database/index.ts';
import type { KitSource, WorkExchangePort } from '../../board/index.ts';
import { CardKeys } from './card-keys.ts';
import { hostCheck, type HostCheckPort } from './host-check.ts';
import type { CardRow, Integrated, IntegrateMode, NewCardRow, ProjectBindings, ProjectFile, ReadyItem } from './project-port.ts';

// Phase 2: the board's starts, copies and git, each from a feature's public export.
export interface ProjectWork {
  ready(projectId: string, met?: (blockerId: string) => Promise<boolean>, inRun?: { ids: ReadonlySet<string>; running: ReadonlySet<string> }): Promise<string[]>;
  admit(projectId: string, cardId: string): Promise<void>;
  working(projectId: string, cardId: string, sessionId: string, own: string[]): Promise<void>;
  ended(projectId: string, cardId: string, to: 'in_review' | 'blocked' | 'todo', reason: string | null, sessions: string[]): Promise<boolean>;
  freeSlots(): number;
  freeCopies(): number;
  // Discards the run's copies that hold no commit and no change; a copy with work stays for the person. The number dropped.
  dropEmpty(runId: string): Promise<number>;
  // Removes the folder of an item copy whose branch is inside the run's branch; the branch stays. The number released.
  releaseMerged(runId: string, into: string): Promise<number>;
  undeclared: 'alone' | 'parallel';
  copies(runIds: string[]): { runId?: string; branch: string }[];
  integrate(root: string, into: string, branch: string, mode: IntegrateMode): Promise<Integrated>;
  merged(root: string, into: string, branch: string): Promise<boolean>;
  lockMs: number;
}

// What the composition root hands in, each from a feature's public export.
export interface ProjectSources {
  limits: ProjectBindings['limits'];
  root(projectId: string): string | null;
  listFiles(root: string, q: { folder: string; pattern?: string; exclude?: string[]; changedSince?: string }): Promise<ProjectFile[]>;
  kit: KitSource;
  board: WorkExchangePort;
  label(projectId: string, number: number): string;
  work?: ProjectWork;
  hostCheck?: HostCheckPort;
}

const ENDS = { finished: 'in_review', failed: 'blocked', cancelled: 'todo' } as const;

export function settlesAtEnd(card: Pick<BoardCard, 'status' | 'kind' | 'sessionIds'>, to: 'in_review' | 'blocked' | 'todo', own: string[]): boolean {
  const last = card.sessionIds.at(-1);
  return !(card.status === 'done' || (to === 'in_review' && card.kind === 'epic') || (last && !own.includes(last)));
}

// Cards a run moved with its own card step; at that run's end the move stands and the outcome does not overwrite it.
// shortcut: held in this process, so a restart mid-run forgets it and the run's end moves the card as before.
const movedByRun = new Map<string, Set<string>>();
const markMoved = (runId: string, cardId: string) => { const set = movedByRun.get(runId) ?? new Set<string>(); set.add(cardId); movedByRun.set(runId, set); };
const takeMoved = (runId: string, cardId: string): boolean => {
  const set = movedByRun.get(runId);
  const had = !!set?.delete(cardId);
  if (set && !set.size) movedByRun.delete(runId);
  return had;
};

// shortcut: one process holds the lock; a second ERZA on the same project would need a lock in the database.
const held = new Map<string, Promise<void>>();
async function locked<T>(key: string, ms: number, work: () => Promise<T>): Promise<T> {
  const before = held.get(key) ?? Promise.resolve();
  let release = () => {};
  const mine = new Promise<void>((r) => { release = r; });
  const chain = before.then(() => mine);
  held.set(key, chain);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((r) => { timer = setTimeout(() => r('late'), ms); });
  if ((await Promise.race([before.then(() => 'got' as const), late])) === 'late') { void before.then(release); throw new Error(`The project's merge lock was not free within ${Math.round(ms / 1000)} seconds (ACC_WORKFLOW_INTEGRATE_LOCK_MS); nothing was merged.`); }
  clearTimeout(timer);
  try { return await work(); } finally { release(); if (held.get(key) === chain) held.delete(key); }
}

const cut = (text: string, chars: number) => (text.length > chars ? `${text.slice(0, chars - 1)}…` : text);

function rowOf(c: BoardCard, label: string, open: Set<string>): CardRow & { blocked: boolean; parentId: string | null } {
  return {
    id: c.id, number: c.number, label, title: c.title, status: c.status, kind: c.kind, priority: c.priority, labels: c.labels, assignee: c.assignee,
    task: c.links.task, spec: c.links.spec, blockedBy: c.blockedBy, budgetUsd: c.budgetUsd,
    blocked: c.status === 'blocked' || c.blockedBy.some((b) => open.has(b)), parentId: c.parentId,
  };
}

type Wired = ProjectSources & { audit: Audit; children: (runId: string) => Promise<string[]>; cardOf: (runId: string) => Promise<string | null>; rootOf: (runId: string) => Promise<string>; runBranch: (runId: string) => string };

export function projectBindings(s: Wired & { db: () => Promise<Database> }): ProjectBindings {
  const keys = new CardKeys(s.db);
  const rootOf = (projectId: string) => { const root = s.root(projectId); if (!root) throw new Error('The run\'s project is not known, so the step does not run.'); return root; };
  const newCard = (c: NewCardRow, status: 'backlog' | 'todo', parent?: string) => s.board.validate({
    title: c.title, status, ...(c.description === undefined ? {} : { description: c.description }), ...(c.labels ? { labels: c.labels } : {}),
    ...(c.criteria ? { criteria: c.criteria.map((text) => ({ text })) } : {}), ...(parent ? { parentId: parent } : {}),
    ...(c.spec ? { links: { files: [], branch: null, spec: c.spec } } : {}),
  });
  return {
    limits: s.limits,
    files: (projectId, q) => s.listFiles(rootOf(projectId), q),
    kitTasks: async (projectId, q) => {
      rootOf(projectId);
      return s.kit.list(projectId)
        .filter((t) => (!q.states?.length || q.states.includes(t.state)) && (!q.scope || t.ref.startsWith(`${q.scope}/`)))
        .map((t) => ({ ref: t.ref, title: t.title, state: t.state, owner: t.owner, writes: t.writes, needs: t.needs, accept: t.accept, goal: t.goal, reason: t.reason }));
    },
    cards: async (projectId, q) => {
      rootOf(projectId);
      const all = await s.board.list(projectId);
      const open = new Set(all.filter((c) => c.status !== 'done').map((c) => c.id));
      const rows = all.sort((a, b) => a.number - b.number).map((c) => rowOf(c, s.label(projectId, c.number), open))
        .filter((c) => (!q.status?.length || q.status.includes(c.status)) && (!q.label || c.labels.includes(q.label)) && (q.parent === undefined || c.parentId === q.parent) && (q.blocked === undefined || c.blocked === q.blocked));
      return rows.slice(0, q.limit ?? rows.length).map(({ blocked: _b, parentId: _p, ...row }) => row);
    },
    createCards: async (r) => {
      rootOf(r.projectId);
      if (r.cards.length > s.limits.cardsPerStep) throw new Error(`One step makes at most ${s.limits.cardsPerStep} cards; ${r.cards.length} were given.`);
      const wanted = r.cards.map((c) => ({ row: c, card: newCard(c, r.status, r.parent) }));
      const claimed = new Set(await keys.claim({ runId: r.runId, workflowId: r.workflowId, projectId: r.projectId, keys: r.cards.map((c) => c.key), perRun: s.limits.cardsPerRun }));
      const by = { kind: 'app' as const, id: `workflow:${r.workflowId}` };
      let made: BoardCard[];
      try {
        await s.board.guard(r.projectId);
        const fresh = wanted.filter((w) => claimed.has(w.row.key));
        made = await (await s.board.open()).transaction(async (tx) => { const out: BoardCard[] = []; for (const w of fresh) out.push(await s.board.insert(tx, r.projectId, w.card, by)); return out; });
      } catch (e) { await keys.release(r.workflowId, r.projectId, [...claimed]); throw e; }
      const freshKeys = wanted.filter((w) => claimed.has(w.row.key)).map((w) => w.row.key);
      await keys.settle(r.workflowId, r.projectId, made.map((c, i) => ({ key: freshKeys[i], cardId: c.id })));
      for (const c of made) await s.board.announce(r.projectId, c.id, c.status);
      if (made.length) s.audit({ actor: 'app', area: 'workflows', action: 'cards created by workflow', projectId: r.projectId, detail: `run ${r.runId}, workflow ${r.workflowId}: ${made.length} cards`, outcome: 'created' });
      const held = new Map((await keys.held(r.workflowId, r.projectId, r.cards.filter((c) => !claimed.has(c.key)).map((c) => c.key))).map((k) => [k.key, k.cardId]));
      return Promise.all(r.cards.map(async (c) => {
        const i = freshKeys.indexOf(c.key);
        if (i >= 0) return { id: made[i].id, number: made[i].number, key: c.key, created: true };
        const id = held.get(c.key) ?? '';
        const existing = id ? await s.board.get(r.projectId, id) : null;
        return { id, number: existing?.number ?? 0, key: c.key, created: false };
      }));
    },
    changeCard: async (r) => {
      rootOf(r.projectId);
      if (!(await s.board.get(r.projectId, r.cardId))) throw new Error('No such card in this project.');
      const text = (t: string) => cut(redactSecrets(t).text, s.limits.commentChars);
      if (r.status) { await s.board.settle(r.projectId, r.cardId, r.status, r.reason === undefined ? null : text(r.reason)); markMoved(r.runId, r.cardId); }
      const full = !!r.comment && (await s.board.comments(r.cardId, null, s.limits.commentsMax)).items.length >= s.limits.commentsMax;
      if (r.comment && !full) await s.board.comment(r.projectId, r.cardId, text(r.comment), { kind: 'app' });
      if (full) s.audit({ actor: 'app', area: 'workflows', action: 'card comment skipped', projectId: r.projectId, detail: `run ${r.runId}: card ${r.cardId} holds ${s.limits.commentsMax} comments`, outcome: 'refused' });
      s.audit({ actor: 'app', area: 'workflows', action: 'card changed by workflow', projectId: r.projectId, detail: `run ${r.runId}: card ${r.cardId}${r.status ? ` to ${r.status}` : ''}${r.comment ? ', with a comment' : ''}`, outcome: 'changed' });
    },
    ...(s.work ? phaseTwo(s, s.work, rootOf) : {}),
  };
}

function phaseTwo(s: Wired, w: ProjectWork, rootOf: (projectId: string) => string): Partial<ProjectBindings> {
  // A blocker card counts as met once the branch of an item of this run that worked on it is merged into the run's branch.
  const integrated = async (runId: string, root: string, cardId: string) => {
    const kids = await s.children(runId);
    const mine = (await Promise.all(kids.map(async (id) => ((await s.cardOf(id)) === cardId ? id : null)))).filter((id): id is string => !!id);
    for (const c of w.copies(mine)) if (await w.merged(root, s.runBranch(runId), c.branch)) return true;
    return false;
  };
  return {
    ready: async (r) => {
      const root = rootOf(r.projectId);
      const running = r.running ?? [];
      const inRun = r.exclude ? { ids: new Set(r.exclude), running: new Set(running) } : undefined;
      const ids = await w.ready(r.projectId, r.dependsOn === 'integrated' ? (b) => integrated(r.runId, root, b) : undefined, inRun);
      const cards = new Map((await s.board.list(r.projectId)).map((c) => [c.id, c]));
      const writesOf = (c: BoardCard | undefined) => (c?.links.task ? s.kit.find(r.projectId, c.links.task)?.writes ?? [] : []);
      const cap = Math.max(0, Math.min(r.max ?? Infinity, w.freeSlots(), w.freeCopies()));
      // A first wave with nothing going would end the loop as if all work were done: say what is in the way. A refill just waits for the merge to free copies.
      if (ids.length && !cap && !running.length && !inRun) {
        const why = w.freeCopies() <= 0 ? 'every separate copy is in use: discard the copies you no longer need on the Projects page, or raise ACC_ISOLATION_WORKTREE_LIMIT' : 'every session slot is taken: wait for running sessions to end';
        throw new Error(`${ids.length === 1 ? '1 card is' : `${ids.length} cards are`} ready, but none can start: ${why}.`);
      }
      const alone = (r.undeclared ?? w.undeclared) === 'alone';
      if (alone && running.some((id) => !writesOf(cards.get(id)).length)) return [];
      const out: ReadyItem[] = [];
      for (const id of ids) {
        const c = cards.get(id);
        if (!c || out.length >= cap) continue;
        const writes = writesOf(c);
        if (alone && !writes.length && out.length + running.length) continue;
        out.push({ cardId: c.id, label: s.label(r.projectId, c.number), title: c.title, writes });
        if (alone && !writes.length) break;
      }
      return out;
    },
    integrate: async (r) => {
      const root = rootOf(r.projectId);
      const origin = await s.rootOf(r.branch);
      const copy = w.copies(await s.children(r.runId)).find((c) => c.branch === r.branch || c.runId === r.branch || c.runId === origin);
      if (!copy) {
        s.audit({ actor: 'app', area: 'workflows', action: 'integration refused', projectId: r.projectId, detail: `run ${r.runId}: not an item branch of this run`, outcome: 'refused' });
        throw new Error('That is not the branch of an item of this run, so nothing was merged.');
      }
      const out = await locked(r.projectId, w.lockMs, () => w.integrate(root, s.runBranch(r.runId), copy.branch, r.mode));
      const action = { merged: 'item integrated', conflict: 'integration conflict', undone: 'integration undone', clean: null }[out.outcome];
      if (out.outcome === 'merged' && r.mode === 'merge') await w.releaseMerged(copy.runId ?? r.branch, s.runBranch(r.runId)).catch((e: unknown) => s.audit({ actor: 'app', area: 'workflows', action: 'merged copy not released', projectId: r.projectId, detail: `run ${r.runId}: ${e instanceof Error ? e.message : String(e)}`, outcome: 'failed' }));
      if (action) s.audit({ actor: 'app', area: 'workflows', action, projectId: r.projectId, detail: `run ${r.runId}: ${copy.branch}, ${out.files.length} files`, outcome: out.outcome });
      return out;
    },
    ...(s.hostCheck ? { hostCheck: hostCheck({ port: s.hostCheck, board: s.board, kit: s.kit, runBranch: s.runBranch, audit: s.audit }) } : {}),
    admit: (projectId, cardId) => { rootOf(projectId); return w.admit(projectId, cardId); },
    working: (projectId, cardId, sessionId, own) => w.working(projectId, cardId, sessionId, own),
    ended: async (r) => {
      // A cancelled or failed item would otherwise hold its copy, and the copy limit, until someone discards it by hand.
      if (r.outcome !== 'finished') await w.dropEmpty(r.runId).catch((e: unknown) => s.audit({ actor: 'app', area: 'workflows', action: 'empty copy not released', projectId: r.projectId, detail: `run ${r.runId}: ${e instanceof Error ? e.message : String(e)}`, outcome: 'failed' }));
      if (takeMoved(r.runId, r.cardId) && r.outcome === 'finished') return;
      const to = ENDS[r.outcome];
      if (!await w.ended(r.projectId, r.cardId, to, to === 'blocked' && r.reason ? cut(redactSecrets(r.reason).text, s.limits.commentChars) : null, r.sessions)) return;
      s.audit({ actor: 'app', area: 'workflows', action: 'card changed by workflow', projectId: r.projectId, detail: `run ${r.runId}: card ${r.cardId} to ${to} at the run's end`, outcome: 'changed' });
    },
  };
}
