import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { CARD_KINDS, CARD_PRIORITIES, CARD_SORTS, CARD_STATUSES, KIT_REF, type BoardCardPatch, type BoardQuery, type Criterion, type NewCard } from '../../../../contracts/board.ts';
import type { AgileConfig } from '../../shared/config/agile.ts';
import type { BoardConfig } from '../../shared/config/board.ts';
import { HttpError } from '../../shared/http.ts';

const bad = (error: z.ZodError): never => { throw new HttpError(error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ')); };

export const projectPath = (chars: number) => z.string().trim().min(1).max(chars).refine((p) => !p.includes('\0') && !p.includes('\\') && !/^([a-zA-Z]:|\/)/.test(p) && !p.split('/').includes('..'), 'must be a path inside the project');

export function cardSchemas(cfg: BoardConfig & Pick<AgileConfig, 'agileDoneWhenChars'>) {
  const labels = z.array(z.string().trim().min(1).max(cfg.boardLabelChars)).max(cfg.boardLabelsMax).transform((l) => [...new Set(l)]);
  const assignee = z.union([
    z.strictObject({ kind: z.literal('person') }),
    z.strictObject({ kind: z.literal('persona'), personaId: z.string().min(1) }),
    z.strictObject({ kind: z.literal('agent'), profileId: z.string().min(1) }),
  ]).nullable();
  const criterion = z.strictObject({ id: z.string().min(1).optional(), text: z.string().trim().min(1).max(cfg.boardCriterionChars), state: z.enum(['open', 'met', 'unmet']).default('open'), command: z.string().trim().min(1).max(cfg.boardCriterionChars).optional() })
    .transform((c): Criterion => ({ id: c.id ?? randomUUID(), text: c.text, state: c.state, setBy: c.state === 'open' ? null : 'person', ...(c.command ? { command: c.command } : {}) }));
  const links = z.strictObject({ files: z.array(projectPath(cfg.boardLinkChars)).max(cfg.boardLinksMax), branch: z.string().trim().min(1).max(cfg.boardLinkChars).nullable(), task: z.string().max(cfg.boardLinkChars).regex(KIT_REF, 'must look like S-001/T-001').nullable().optional(), spec: projectPath(cfg.boardLinkChars).nullable().optional() });
  const fields = {
    title: z.string().trim().min(1).max(cfg.boardTitleChars), description: z.string().max(cfg.boardDescriptionChars),
    priority: z.enum(CARD_PRIORITIES), labels, assignee, criteria: z.array(criterion).max(cfg.boardCriteriaMax),
    blockedBy: z.array(z.string().min(1)).max(cfg.boardBlockersMax), parentId: z.string().min(1).nullable(),
    links, budgetUsd: z.number().finite().nonnegative().nullable(),
    doneWhen: z.string().trim().max(cfg.agileDoneWhenChars).regex(/^[^\r\n]*$/, 'must be one line').transform((v) => v || null).nullable(), nonCode: z.boolean(),
  };
  const newCard = z.strictObject({ ...fields, status: z.enum(CARD_STATUSES), kind: z.enum(CARD_KINDS) }).partial().required({ title: true });
  const patch = z.strictObject({ ...fields, version: z.number().int().positive(), status: z.enum(CARD_STATUSES.filter((s) => s !== 'done' && s !== 'in_progress') as ['backlog', 'todo', 'in_review', 'blocked']) }).partial().required({ version: true });
  return {
    newCard: (body: unknown): NewCard => {
      refuseDone(body);
      const r = newCard.safeParse(body);
      return r.success ? (r.data as NewCard) : bad(r.error);
    },
    patch: (body: unknown): BoardCardPatch => {
      refuseDone(body);
      const r = patch.safeParse(body);
      return r.success ? (r.data as BoardCardPatch) : bad(r.error);
    },
  };
}

function refuseDone(body: unknown): void {
  if (body && typeof body === 'object' && (body as { status?: unknown }).status === 'done') throw new HttpError('Done is the person\'s own step: use Mark done, not a field change.');
}

const csv = (v: string | undefined) => (v ? v.split(',').filter(Boolean) : undefined);

export function parseQuery(raw: Record<string, string | undefined>, cfg: BoardConfig): BoardQuery {
  const status = csv(raw.status);
  if (status?.some((s) => !(CARD_STATUSES as readonly string[]).includes(s))) throw new HttpError(`status must be some of ${CARD_STATUSES.join(', ')}.`);
  const priority = csv(raw.priority);
  if (priority?.some((s) => !(CARD_PRIORITIES as readonly string[]).includes(s))) throw new HttpError(`priority must be some of ${CARD_PRIORITIES.join(', ')}.`);
  if (raw.sort && !(CARD_SORTS as readonly string[]).includes(raw.sort)) throw new HttpError(`sort must be one of ${CARD_SORTS.join(', ')}.`);
  const limit = raw.limit === undefined ? undefined : Number(raw.limit);
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) throw new HttpError('limit must be a positive whole number.');
  return {
    ...(status ? { status: status as BoardQuery['status'] } : {}), ...(priority ? { priority: priority as BoardQuery['priority'] } : {}),
    ...(raw.assignee ? { assignee: raw.assignee } : {}), ...(raw.label ? { label: raw.label } : {}), ...(raw.parent ? { parent: raw.parent } : {}),
    ...(raw.blocked === 'true' || raw.blocked === 'false' ? { blocked: raw.blocked === 'true' } : {}), ...(raw.q ? { q: raw.q.slice(0, cfg.boardTitleChars) } : {}),
    ...(raw.sort ? { sort: raw.sort as BoardQuery['sort'] } : {}), ...(limit ? { limit: Math.min(limit, cfg.boardPage) } : {}), ...(raw.after ? { after: raw.after } : {}),
  };
}
