import path from 'node:path';
import type { CapacityPort } from '../../../../contracts/agile.ts';
import { KIT_CLOSED_STATES, KIT_NOT_READY_STATES, type BoardCard, type BoardCardRow, type CardStartPlan, type ReadyPlan } from '../../../../contracts/board.ts';
import type { Audit } from '../../shared/audit.ts';
import type { BoardConfig } from '../../shared/config/board.ts';
import { HttpError } from '../../shared/http.ts';
import { slug } from '../../shared/text.ts';
import { PERSONAL_SCOPE } from '../access/index.ts';
import type { KitSource } from './kit.ts';
import { cardRequest, type RouteWork } from './routing.ts';
import type { Board } from './service.ts';

const PERSON = { kind: 'person' } as const;
const STARTABLE: readonly BoardCard['status'][] = ['backlog', 'todo', 'blocked'];

export interface StartDeps {
  board: Board; config: BoardConfig; kit: KitSource; prefix: (projectId: string) => string; uncommitted: (projectId: string) => Promise<number>;
  capacity: CapacityPort; audit: Audit;
  route?: RouteWork;
  // How long a person's Start anyway stays valid for the session start that follows it.
  passMs: number;
}

export function branchName(config: BoardConfig, label: string, title: string): string {
  const words = slug(title, config.boardBranchSlugChars);
  return `${config.boardBranchPrefix}/${label}${words ? `-${words}` : ''}`;
}

// A hand-edited link may not be a usable ref; such a name is replaced, never passed on.
export const isCardBranch = (config: BoardConfig, branch: string | null): branch is string => !!branch && branch.startsWith(`${config.boardBranchPrefix}/`) && /^[\w./-]+$/.test(branch) && !/\.\.|\/\/|\.lock$|\/$/.test(branch);

// shortcut: folder prefix before the first glob character, compared on path boundaries; upgrade to real glob intersection if kits write patterns like src/**/a.ts
const stem = (glob: string): string => glob.replaceAll('\\', '/').replace(/^\.\//, '').split(/[*?[]/)[0].replace(/\/+$/, '');
const within = (a: string, b: string): boolean => a === b || a === '' || b === '' || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
export const writesOverlap = (a: readonly string[], b: readonly string[]): boolean => a.some((x) => b.some((y) => within(stem(x), stem(y))));

const WILD = /[*?[]/;
export const withinWrites = (file: string, writes: readonly string[]): boolean => {
  const f = path.posix.normalize(file.replaceAll('\\', '/'));
  if (f === '..' || f.startsWith('../') || path.isAbsolute(f)) return false;
  return writes.some((g) => {
    const n = g.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '');
    return WILD.test(n) ? path.matchesGlob(f, n) : f === n || f.startsWith(`${n}/`);
  });
};

export class CardStarts {
  private readonly d: StartDeps;
  private readonly passes = new Map<string, number>();
  constructor(d: StartDeps) { this.d = d; }

  // The session start that follows a plan: the same limits apply, and only a person's pass from plan lets one through.
  async admit(projectId: string, cardId: string): Promise<void> {
    const card = await this.d.board.cards.get(PERSONAL_SCOPE, projectId, cardId);
    if (!card) throw new HttpError('No such card in this project.', 404);
    if (card.kind === 'epic') throw new HttpError('An epic is a goal, not work: start one of its cards.');
    if (!STARTABLE.includes(card.status)) return;
    const until = this.passes.get(cardId);
    this.passes.delete(cardId);
    if (until !== undefined && until > Date.now()) return;
    const decision = await this.d.capacity.check(projectId, card.budgetUsd);
    if (!decision.ok) throw new HttpError(decision.reason, 409, `${decision.code}`);
  }

  private label(projectId: string, number: number): string { return `${this.d.prefix(projectId)}-${number}`; }

  private async branchOf(projectId: string, card: BoardCard): Promise<string> {
    if (isCardBranch(this.d.config, card.links.branch)) return card.links.branch;
    const branch = branchName(this.d.config, this.label(projectId, card.number), card.title);
    await this.d.board.cards.update(PERSONAL_SCOPE, projectId, card.id, { version: card.version, links: { files: card.links.files, branch } }, PERSON);
    return branch;
  }

  async plan(projectId: string, id: string, anyway: boolean, note: (detail: string) => void, override?: string, agent?: { profileId: string; model?: string | null }): Promise<CardStartPlan> {
    const { cards, activity } = this.d.board;
    const card = await cards.get(PERSONAL_SCOPE, projectId, id);
    if (!card) throw new HttpError('No such card in this project.', 404);
    if (card.kind === 'epic') throw new HttpError('An epic is a goal, not work: start one of its cards.');
    if (!STARTABLE.includes(card.status)) throw new HttpError('That card is already being worked on or finished. Put it back to to do first.', 409);
    const decision = (this.passes.get(card.id) ?? 0) > Date.now() ? { ok: true as const } : await this.d.capacity.check(projectId, card.budgetUsd);
    if (!decision.ok) {
      if (!override) throw new HttpError(decision.reason, 409, `${decision.code}`);
      await activity.add(card.id, PERSON, 'field', null, { field: 'start-override', code: decision.code, reason: override });
      this.d.audit({ actor: 'person', area: 'agile', action: 'limit overridden', projectId, detail: `card ${card.number}, ${decision.code}: ${override}`, outcome: 'started' });
      this.passes.set(card.id, Date.now() + this.d.passMs);
    }
    const waiting = (await cards.detailRows(PERSONAL_SCOPE, projectId, card.blockedBy)).filter((r) => r.status !== 'done');
    const names = waiting.map((r) => this.label(projectId, r.number)).join(', ');
    if (waiting.length && !anyway) throw new HttpError(`Waiting for ${names}. Start anyway?`, 409, 'waiting');
    const task = card.links.task ? this.d.kit.find(projectId, card.links.task) : null;
    const closed = task && KIT_CLOSED_STATES.includes(task.state) ? task : null;
    if (closed && !anyway) throw new HttpError(`The kit task ${closed.ref} is ${closed.state}. Start anyway?`, 409, 'kit-closed');
    const parent = card.parentId ? await cards.get(PERSONAL_SCOPE, projectId, card.parentId) : null;
    const from = parent ? await this.branchOf(projectId, parent) : null;
    const branch = await this.branchOf(projectId, (await cards.get(PERSONAL_SCOPE, projectId, id))!);
    if (waiting.length) {
      await activity.add(card.id, PERSON, 'field', null, { field: 'start', anyway: true, waitingFor: names });
      note(`card ${card.number} started while waiting for ${names}`);
    }
    const fresh = (await cards.get(PERSONAL_SCOPE, projectId, id))!;
    const routing = this.d.route ? await this.d.route(cardRequest(projectId, fresh, task?.writes ?? [], agent ? { profileId: agent.profileId, model: agent.model ?? null } : null, { profileId: agent?.profileId })) : undefined;
    return { branch, from, prBase: from, uncommitted: await this.d.uncommitted(projectId), ...(routing ? { routing } : {}) };
  }

  // met: a blocker not yet done counts as met when it says so (a workflow's dependsOn integrated); absent, only done counts.
  // inRun: cards a workflow run already holds are never picked again; those still running keep their files and place.
  async ready(projectId: string, preview = false, met?: (blockerId: string) => Promise<boolean>, inRun?: { ids: ReadonlySet<string>; running: ReadonlySet<string> }): Promise<ReadyPlan> {
    const { cards } = this.d.board;
    const { boardStartAllMax: max, boardPage } = this.d.config;
    const query = (status: BoardCard['status'][], blocked?: boolean) => cards.list(PERSONAL_SCOPE, projectId, { status, sort: 'position', limit: boardPage, ...(blocked === undefined ? {} : { blocked }) });
    const writesOf = (c: BoardCardRow): string[] => (c.links.task ? this.d.kit.find(projectId, c.links.task)?.writes ?? [] : []);
    const claimed = (await query(['in_progress'])).cards.map((c) => ({ c, writes: writesOf(c) }));
    const out: ReadyPlan = { start: [], skipped: [], max, more: 0, uncommitted: 0 };
    const planned = { count: 0, usd: 0 };
    for (const c of (await query(['todo'], met ? undefined : false)).cards) {
      if (c.kind === 'epic') continue;
      if (inRun?.ids.has(c.id)) {
        if (inRun.running.has(c.id)) { claimed.push({ c, writes: writesOf(c) }); planned.count++; planned.usd += c.budgetUsd ?? 0; }
        continue;
      }
      if (met && c.blocked) {
        const waiting: string[] = [];
        for (const b of (await cards.detailRows(PERSONAL_SCOPE, projectId, c.blockedBy)).filter((r) => r.status !== 'done')) if (!(await met(b.id))) waiting.push(this.label(projectId, b.number));
        if (waiting.length) { out.skipped.push({ id: c.id, reason: `${this.label(projectId, c.number)} waits for ${waiting.join(', ')}` }); continue; }
      }
      const task = c.links.task ? this.d.kit.find(projectId, c.links.task) : null;
      if (task && (KIT_CLOSED_STATES.includes(task.state) || KIT_NOT_READY_STATES.includes(task.state))) { out.skipped.push({ id: c.id, reason: `${this.label(projectId, c.number)} is linked to kit task ${task.ref}, which is ${task.state}` }); continue; }
      const writes = writesOf(c);
      const clash = writes.length ? claimed.find((o) => o.writes.length && writesOverlap(writes, o.writes)) : undefined;
      if (clash) { out.skipped.push({ id: c.id, reason: `${this.label(projectId, c.number)} writes to the same files as ${this.label(projectId, clash.c.number)}` }); continue; }
      const decision = await this.d.capacity.check(projectId, c.budgetUsd, planned);
      if (!decision.ok) { out.skipped.push({ id: c.id, reason: `${this.label(projectId, c.number)}: ${decision.reason}` }); continue; }
      if (out.start.length >= max) { out.more++; out.skipped.push({ id: c.id, reason: `only ${max} start at once` }); continue; }
      out.start.push(c.id);
      planned.count++; planned.usd += c.budgetUsd ?? 0;
      claimed.push({ c, writes });
    }
    out.uncommitted = out.start.length && !preview ? await this.d.uncommitted(projectId) : 0;
    if (this.d.route && out.start.length) {
      const route = this.d.route;
      const byId = new Map((await query(['todo'], met ? undefined : false)).cards.map((c) => [c.id, c]));
      out.routing = Object.fromEntries(await Promise.all(out.start.map(async (cid) => [cid, await route(cardRequest(projectId, byId.get(cid)!, writesOf(byId.get(cid)!), null, {}))] as const)));
    }
    return out;
  }
}

