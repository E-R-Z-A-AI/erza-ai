import type { CarryOver, CarryProposal, Iteration, IterationChange, IterationInput, IterationPatch, IterationPlan } from '../../../../../contracts/iterations.ts';
import type { Audit } from '../../../shared/audit.ts';
import type { AgileConfig } from '../../../shared/config/agile.ts';
import { HttpError } from '../../../shared/http.ts';
import { isUniqueViolation } from '../../../shared/infrastructure/database/unique.ts';
import { DAY_MS } from '../../../shared/time.ts';
import type { BoardReader } from '../../board/index.ts';
import type { EstimateStore } from '../estimate/store.ts';
import { proposeCarry, reasonOf } from './carry.ts';
import { cardIdsOf, capacityOf, dateOf, goalOf, nameOf, versionOf } from './input.ts';
import { loadOf, suggestCapacity, verdictOf } from './plan.ts';
import type { IterationStore } from './store.ts';

export type IterationEvent = { name: 'iteration-started' | 'iteration-ended' | 'iteration-closed'; projectId: string; iterationId: string };

export interface IterationDeps {
  store: IterationStore; estimates: EstimateStore; reader: BoardReader; audit: Audit;
  config: Pick<AgileConfig, 'agileIterationDays' | 'agileIterationNameWords' | 'agileIterationGoalChars' | 'agileVelocityDays' | 'agileSuggestMinDays' | 'agileAutoEnd' | 'agileCommitOverNeedsConfirm'>;
  enabled: (projectId: string) => boolean;
  emit: (e: IterationEvent) => void;
  now?: () => number;
}

const PERSON = 'person';

export class IterationService {
  private readonly d: IterationDeps;
  constructor(d: IterationDeps) { this.d = d; }
  private now() { return (this.d.now ?? Date.now)(); }
  enabled(projectId: string): boolean { return this.d.enabled(projectId); }
  private note(it: Iteration, action: string, detail: string, outcome: string, actor = PERSON) { this.d.audit({ actor: actor as 'person', area: 'agile', action, projectId: it.projectId, detail: `${it.name}: ${detail}`, outcome }); }

  list(projectId: string): Promise<Iteration[]> { return this.d.store.list(projectId); }

  find(projectId: string, id: string): Promise<Iteration | null> { return this.d.store.get(projectId, id); }

  changesOf(id: string): Promise<IterationChange[]> { return this.d.store.changes(id); }

  private async need(projectId: string, id: string): Promise<Iteration> {
    const it = await this.d.store.get(projectId, id);
    if (!it) throw new HttpError('No such iteration in this project.', 404);
    return it;
  }

  private async uniqueName(projectId: string, name: string, self?: string): Promise<void> {
    const key = name.toLowerCase();
    if ((await this.d.store.list(projectId)).some((o) => o.id !== self && o.name.toLowerCase() === key)) throw new HttpError(`This project already has an iteration called "${name}". Pick another name.`, 409, 'iteration-name-taken');
  }

  async create(projectId: string, body: Record<string, unknown>): Promise<Iteration> {
    const cfg = this.d.config;
    const input: IterationInput = { name: nameOf(body.name, cfg), goal: body.goal === undefined ? '' : goalOf(body.goal, cfg) };
    await this.uniqueName(projectId, input.name);
    const start = body.startsAt === undefined ? new Date(this.now()).toISOString() : dateOf(body.startsAt, 'startsAt');
    const end = body.endsAt === undefined ? new Date(Date.parse(start) + cfg.agileIterationDays * DAY_MS).toISOString() : dateOf(body.endsAt, 'endsAt');
    if (Date.parse(end) <= Date.parse(start)) throw new HttpError('The window must end after it starts.');
    const id = await this.d.store.insert({ projectId, name: input.name, goal: input.goal, startsAt: start, endsAt: end, capacity: { reviews: 0, usd: null } }, new Date(this.now()).toISOString());
    const it = await this.need(projectId, id);
    this.note(it, 'iteration created', `${start} to ${end}`, 'planned');
    return it;
  }

  async patch(projectId: string, id: string, body: Record<string, unknown>): Promise<Iteration> {
    const it = await this.need(projectId, id);
    if (it.state === 'closed') throw new HttpError('This iteration is closed and cannot be changed.', 409);
    const version = versionOf(body.version);
    const cap = body.capacity === undefined ? {} : capacityOf(body.capacity);
    const fields = {
      ...(body.name === undefined ? {} : { name: nameOf(body.name, this.d.config) }),
      ...(body.goal === undefined ? {} : { goal: goalOf(body.goal, this.d.config) }),
      ...(body.startsAt === undefined ? {} : { startsAt: dateOf(body.startsAt, 'startsAt') }),
      ...(body.endsAt === undefined ? {} : { endsAt: dateOf(body.endsAt, 'endsAt') }),
      ...cap,
    };
    if (fields.name !== undefined) await this.uniqueName(projectId, fields.name, id);
    if (Date.parse(fields.endsAt ?? it.endsAt) <= Date.parse(fields.startsAt ?? it.startsAt)) throw new HttpError('The window must end after it starts.');
    const cardIds = body.cardIds === undefined ? null : cardIdsOf(body.cardIds);
    if (cardIds) await this.checkCards(it, cardIds);
    if (!(await this.d.store.update(id, version, fields))) throw new HttpError('This iteration was changed somewhere else. Reload it and try again.', 409);
    const at = new Date(this.now()).toISOString();
    const changes = cardIds ? await this.d.store.setCards(it, cardIds, at, PERSON, 'changed by you') : [];
    const next = await this.need(projectId, id);
    this.note(next, 'iteration changed', [...Object.keys(fields), ...(cardIds ? [`cards (${changes.length} changed)`] : [])].join(', ') || 'nothing', next.state);
    return next;
  }

  private async checkCards(it: Iteration, cardIds: string[]): Promise<void> {
    const adding = cardIds.filter((c) => !it.cardIds.includes(c));
    if (!adding.length) return;
    const found = await this.d.reader.work(it.projectId, adding);
    if (found.length !== adding.length) throw new HttpError('One of those cards is not a card of this project.', 404);
    const status = new Map(found.map((r) => [r.card.id, r.card.status]));
    for (const held of await this.d.store.heldElsewhere(it.id, adding)) {
      if (held.state === 'closed' && status.get(held.cardId) === 'done') continue;
      throw new HttpError(held.state === 'closed' ? `A card in ${held.name}, which is closed, can move only when that iteration is closed with a carry-over.` : `A card is already in ${held.name}. Take it out there first.`, 409);
    }
  }

  async plan(projectId: string, id: string): Promise<IterationPlan> {
    const iteration = await this.need(projectId, id);
    const estimates = await this.d.estimates.forProject(projectId);
    const load = loadOf(iteration.cardIds, estimates);
    const windowDays = Math.max(1, Math.round((Date.parse(iteration.endsAt) - Date.parse(iteration.startsAt)) / DAY_MS));
    return {
      iteration, load, verdict: verdictOf(load, iteration.capacity),
      suggested: suggestCapacity(await this.d.reader.work(projectId), windowDays, this.now(), this.d.config.agileVelocityDays, this.d.config.agileSuggestMinDays),
      changes: await this.d.store.changes(id),
    };
  }

  async commit(projectId: string, id: string, confirmOver: boolean): Promise<Iteration> {
    const it = await this.need(projectId, id);
    if (it.state !== 'planned') throw new HttpError('Only a planned iteration can be committed.', 409);
    if (await this.d.store.active(projectId)) throw new HttpError('Another iteration is already active. Close it before committing this one.', 409, 'iteration-active');
    const { verdict, load } = await this.plan(projectId, id);
    if (verdict !== 'within' && this.d.config.agileCommitOverNeedsConfirm && !confirmOver) {
      throw new HttpError(`This plan is over capacity (${load.estimatedReviews} reviews and ${load.estimatedUsd === null ? 'no known dollars' : `$${load.estimatedUsd}`} planned). Commit anyway?`, 409, 'over-capacity');
    }
    try {
      if (!(await this.d.store.commit(it, new Date(this.now()).toISOString()))) throw new HttpError('Only a planned iteration can be committed.', 409);
    } catch (e) {
      if (isUniqueViolation(e)) throw new HttpError('Another iteration is already active. Close it before committing this one.', 409, 'iteration-active');
      throw e;
    }
    const next = await this.need(projectId, id);
    this.note(next, 'iteration committed', verdict === 'within' ? `${load.cards} cards, within capacity` : `${load.cards} cards, ${verdict}${confirmOver ? ', confirmed' : ''}`, 'active');
    this.d.emit({ name: 'iteration-started', projectId, iterationId: id });
    return next;
  }

  async carryProposal(projectId: string, id: string): Promise<CarryProposal> {
    const it = await this.need(projectId, id);
    const next = (await this.d.store.list(projectId)).find((o) => o.id !== id && (o.state === 'planned' || o.state === 'active')) ?? null;
    return proposeCarry(it, await this.d.reader.work(projectId, it.cardIds), next);
  }

  async close(projectId: string, id: string, carry: CarryOver | undefined): Promise<Iteration> {
    const it = await this.need(projectId, id);
    if (it.state !== 'ended' && it.state !== 'active') throw new HttpError('Only an iteration that has started can be closed.', 409);
    const ids = carry ? cardIdsOf(carry.cardIds) : [];
    if (ids.some((c) => !it.cardIds.includes(c))) throw new HttpError('Only cards of this iteration can be carried over.');
    const release = carry?.release ? cardIdsOf(carry.release) : [];
    if (release.some((c) => !it.cardIds.includes(c))) throw new HttpError('Only cards of this iteration can be released.');
    const records = ids.length ? await this.d.reader.work(projectId, ids) : [];
    if (records.some((r) => reasonOf(r) === null)) throw new HttpError('A finished card has nothing to carry over.');
    const to = carry?.to ?? { kind: 'backlog' as const };
    if (ids.length && to.kind === 'backlog' && records.some((r) => r.card.status === 'in_review')) throw new HttpError('A card waiting for review stays with you: review it, or carry it to another iteration.', 409);
    let target: Iteration | null = null;
    if (ids.length && to.kind === 'iteration') {
      target = await this.d.store.get(projectId, to.id);
      if (!target || target.id === id || (target.state !== 'planned' && target.state !== 'active')) throw new HttpError('Carry cards to a planned or active iteration of this project.', 409);
    }
    const unfinished = (await this.d.reader.work(projectId, it.cardIds)).filter((r) => reasonOf(r) !== null).map((r) => r.card.id);
    const undecided = unfinished.filter((c) => !ids.includes(c) && !release.includes(c));
    if (undecided.length) throw new HttpError(`Decide for each unfinished card: carry it on or send it back to the backlog (${undecided.length} undecided).`, 400, 'needs-decision');
    await this.d.store.close(it, new Date(this.now()).toISOString(), ids, target?.id ?? null, [...new Set([...ids, ...release])]);
    const next = await this.need(projectId, id);
    this.note(next, 'iteration closed', `${ids.length} card${ids.length === 1 ? '' : 's'} carried to ${target ? target.name : 'the backlog'}${release.length ? `, ${release.length} released to you` : ''}`, 'closed');
    this.d.emit({ name: 'iteration-closed', projectId, iterationId: id });
    return next;
  }

  // Ends windows that have passed, once each; no card changes status.
  async endDue(): Promise<void> {
    if (!this.d.config.agileAutoEnd) return;
    for (const { id, projectId } of await this.d.store.endDue(new Date(this.now()).toISOString())) {
      const it = await this.d.store.get(projectId, id);
      if (it) this.note(it, 'iteration ended', 'the window passed', 'ended', 'app');
      this.d.emit({ name: 'iteration-ended', projectId, iterationId: id });
    }
  }

  // Dollars spent since the commit by the iteration's cards, for the ceiling the start check reads.
  async ceiling(projectId: string): Promise<{ usd: number; spentUsd: number } | null> {
    if (!this.d.enabled(projectId)) return null;
    const it = await this.d.store.active(projectId);
    if (!it || it.capacity.usd === null || !it.committedAt) return null;
    const since = Date.parse(it.committedAt);
    const spent = (await this.d.reader.work(projectId, it.cardIds)).flatMap((r) => r.runs).filter((r) => Date.parse(r.startedAt) >= since).reduce((n, r) => n + (r.costUsd ?? 0), 0);
    return { usd: it.capacity.usd, spentUsd: spent };
  }
}
