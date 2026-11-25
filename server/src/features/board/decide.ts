import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { BoardCard, Criterion } from '../../../../contracts/board.ts';
import type { BoardProposal, ProposalPayloads } from '../../../../contracts/board-proposals.ts';
import type { Audit } from '../../shared/audit.ts';
import type { BoardConfig } from '../../shared/config/board.ts';
import { HttpError } from '../../shared/http.ts';
import type { Scope } from '../access/index.ts';
import { recordActivity } from './activity.ts';
import type { ProposalStore } from './proposals.ts';
import { projectPath } from './schema.ts';
import type { Board } from './service.ts';

type Person = { kind: 'person' };

// The edited payload the person may send is checked against the same caps as a card typed by hand.
function payloadSchemas(cfg: BoardConfig) {
  const text = (max: number) => z.string().trim().min(1).max(max);
  const assignee = z.union([
    z.strictObject({ kind: z.literal('person') }),
    z.strictObject({ kind: z.literal('persona'), personaId: z.string().min(1) }),
    z.strictObject({ kind: z.literal('agent'), profileId: z.string().min(1) }),
  ]);
  return {
    'write-card': z.strictObject({ stage: z.literal('draft'), description: z.string().max(cfg.boardDescriptionChars), criteria: z.array(text(cfg.boardCriterionChars)).max(cfg.boardCriteriaMax) }),
    breakdown: z.strictObject({
      goal: z.string().max(cfg.boardDescriptionChars), dropped: z.array(z.string()).default([]),
      cards: z.array(z.strictObject({
        title: text(cfg.boardTitleChars), description: z.string().max(cfg.boardDescriptionChars), criteria: z.array(text(cfg.boardCriterionChars)).max(cfg.boardCriteriaMax),
        files: z.array(projectPath(cfg.boardLinkChars)).max(cfg.boardLinksMax), dependsOn: z.array(z.number().int().nonnegative()).max(cfg.boardBlockersMax),
      })).min(1).max(cfg.boardBreakdownMaxCards),
    }).refine((b) => b.cards.every((c, i) => c.dependsOn.every((d) => d < i)), 'a card may only wait for a card listed before it'),
    block: z.strictObject({ reason: text(cfg.boardDescriptionChars), trigger: z.enum(['too-long', 'looping', 'no-progress']) }),
    'suggest-next': z.strictObject({ why: z.string().max(cfg.boardDescriptionChars) }),
    'suggest-agent': z.strictObject({ assignee, why: z.string().max(cfg.boardDescriptionChars), basedOn: z.strictObject({ reviews: z.number().int().nonnegative(), approved: z.number().int().nonnegative() }) }),
  } as const;
}

const criteriaOf = (texts: string[]): Criterion[] => texts.map((text) => ({ id: randomUUID(), text, state: 'open', setBy: null }));

// The only code that turns a proposal into a card change, and it takes a person. ERZA's smart code never holds it.
export class ProposalDecider {
  private readonly board: Board;
  private readonly store: ProposalStore;
  private readonly cfg: BoardConfig;
  private readonly audit: Audit;
  private readonly schemas: ReturnType<typeof payloadSchemas>;

  constructor(board: Board, store: ProposalStore, cfg: BoardConfig, audit: Audit) {
    this.board = board;
    this.store = store;
    this.cfg = cfg;
    this.audit = audit;
    this.schemas = payloadSchemas(cfg);
  }

  async apply(scope: Scope, projectId: string, id: string, edited: unknown | null, by: Person): Promise<{ proposal: BoardProposal; cards: BoardCard[] }> {
    if (by.kind !== 'person') throw new HttpError('Only the person applies a proposal.', 403);
    const p = await this.must(scope, projectId, id);
    if (p.kind === 'write-card' && (p.payload as ProposalPayloads['write-card']).stage === 'questions') throw new HttpError('Answer the questions first: there is no draft to apply yet.', 409);
    const parsed = this.schemas[p.kind].safeParse(edited ?? p.payload);
    if (!parsed.success) throw new HttpError(`The proposal does not fit: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'payload'}: ${i.message}`).join('; ')}`);
    const card = p.cardId ? await this.board.cards.get(scope, projectId, p.cardId) : null;
    if (p.cardId && (!card || (p.basis.cardVersion !== null && card.version !== p.basis.cardVersion))) {
      await this.store.close(projectId, id, 'stale');
      throw new HttpError('The card changed since ERZA proposed this, so it was not applied. Ask again if it still fits.', 409);
    }
    if (!(await this.store.close(projectId, id, 'applied'))) throw new HttpError('This proposal was already decided.', 409);
    let cards: BoardCard[];
    try { cards = await this.change(scope, projectId, p, parsed.data as ProposalPayloads[typeof p.kind], card, by); } catch (e) {
      await (await this.board.db.open()).run("UPDATE board_proposal SET state = 'open', decided_at = NULL WHERE id = $1", [id]);
      throw e;
    }
    if (card) await recordActivity(await this.board.db.open(), card.id, by, 'proposal', null, { proposal: id, kind: p.kind, outcome: 'applied' });
    this.audit({ actor: 'person', area: 'board', action: 'proposal applied', projectId, detail: `${p.kind} ${id}${card ? ` on card ${card.number}` : ''}, ${cards.length} card(s) changed`, outcome: 'applied' });
    return { proposal: { ...p, state: 'applied', decidedAt: new Date().toISOString() }, cards };
  }

  async dismiss(scope: Scope, projectId: string, id: string, by: Person): Promise<BoardProposal> {
    if (by.kind !== 'person') throw new HttpError('Only the person dismisses a proposal.', 403);
    const p = await this.must(scope, projectId, id);
    if (!(await this.store.close(projectId, id, 'dismissed'))) throw new HttpError('This proposal was already decided.', 409);
    this.audit({ actor: 'person', area: 'board', action: 'proposal dismissed', projectId, detail: `${p.kind} ${id}`, outcome: 'dismissed' });
    return { ...p, state: 'dismissed', decidedAt: new Date().toISOString() };
  }

  private async must(scope: Scope, projectId: string, id: string): Promise<BoardProposal> {
    const p = await this.store.get(scope, projectId, id);
    if (!p) throw new HttpError('No such proposal in this project.', 404);
    if (p.state !== 'open') throw new HttpError(`This proposal is ${p.state}, so it cannot be changed.`, 409);
    return p;
  }

  private async change(scope: Scope, projectId: string, p: BoardProposal, payload: ProposalPayloads[keyof ProposalPayloads], card: BoardCard | null, by: Person): Promise<BoardCard[]> {
    const { cards } = this.board;
    switch (p.kind) {
      case 'write-card': {
        const d = payload as Extract<ProposalPayloads['write-card'], { stage: 'draft' }>;
        const criteria = [...card!.criteria, ...criteriaOf(d.criteria.filter((t) => !card!.criteria.some((c) => c.text === t)))].slice(0, this.cfg.boardCriteriaMax);
        return [await cards.update(scope, projectId, card!.id, { version: card!.version, description: d.description, criteria }, by)];
      }
      case 'breakdown': return this.breakdown(scope, projectId, payload as ProposalPayloads['breakdown'], card, by);
      case 'block': return [await cards.settle(scope, projectId, card!.id, 'blocked', (payload as ProposalPayloads['block']).reason, card!.status)];
      case 'suggest-next': {
        const first = (await cards.list(scope, projectId, { status: ['todo'], sort: 'position', limit: 1 })).cards[0];
        return [await cards.move(scope, projectId, card!.id, { status: 'todo', ...(first && first.id !== card!.id ? { beforeId: first.id } : {}) }, by)];
      }
      case 'suggest-agent': return [await cards.update(scope, projectId, card!.id, { version: card!.version, assignee: (payload as ProposalPayloads['suggest-agent']).assignee }, by)];
    }
  }

  // All the cards or none: each waits for the cards it names, and they sit under the goal's card when it can hold sub-tasks.
  private async breakdown(scope: Scope, projectId: string, b: ProposalPayloads['breakdown'], card: BoardCard | null, by: Person): Promise<BoardCard[]> {
    await this.board.db.guard(projectId);
    const parentId = card && !card.parentId ? card.id : null;
    const made = await (await this.board.db.open()).transaction(async (tx) => {
      const out: BoardCard[] = [];
      for (const c of b.cards) {
        out.push(await this.board.cards.insertIn(tx, scope, projectId, {
          title: c.title, description: c.description, criteria: criteriaOf(c.criteria), parentId,
          blockedBy: [...new Set(c.dependsOn.map((i) => out[i].id))], links: { files: c.files, branch: null },
        }, by));
      }
      return out;
    });
    for (const c of made) await this.board.announce(projectId, c.id, c.status);
    return made;
  }
}
