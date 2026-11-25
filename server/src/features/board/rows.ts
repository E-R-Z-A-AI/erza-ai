import type { BoardCard, BoardCardRow, CardAssignee, CardKind, CardLinks, CardPriority, CardStatus, Criterion } from '../../../../contracts/board.ts';

export const json = <T>(v: unknown): T => (typeof v === 'string' ? JSON.parse(v) : v) as T;

export interface CardRow {
  id: string; project_id: string; number: number; kind: CardKind; done_when: string | null; non_code: boolean; title: string; description: string; status: CardStatus; priority: CardPriority; labels: unknown;
  assignee: unknown; criteria: unknown; links: unknown; parent_id: string | null; budget_usd: number | null; blocked_reason: string | null;
  position: number; version: number; done_at: string | null; created_at: string; updated_at: string; blocked_by: unknown; session_ids: unknown;
  blocked?: boolean; criteria_done?: number; criteria_total?: number; subtasks_done?: number; subtasks_total?: number;
}

// The card columns plus what lives in other tables, as one row per card.
export const CARD_SELECT = `c.id, c.project_id, c.number, c.kind, c.done_when, c.non_code, c.title, c.description, c.status, c.priority, c.labels, c.assignee, c.criteria, c.links, c.parent_id,
  c.budget_usd, c.blocked_reason, c.position, c.version, c.done_at, c.created_at, c.updated_at,
  COALESCE((SELECT json_agg(d.blocked_by ORDER BY d.blocked_by) FROM board_dependency d WHERE d.card_id = c.id), '[]'::json) AS blocked_by,
  COALESCE((SELECT json_agg(r.session_id ORDER BY r.seq) FROM board_run r WHERE r.card_id = c.id), '[]'::json) AS session_ids,
  EXISTS (SELECT 1 FROM board_dependency d JOIN board_card b ON b.id = d.blocked_by WHERE d.card_id = c.id AND b.status <> 'done') AS blocked,
  (SELECT count(*) FROM jsonb_array_elements(c.criteria) e WHERE e->>'state' = 'met')::int AS criteria_done,
  jsonb_array_length(c.criteria)::int AS criteria_total,
  (SELECT count(*) FROM board_card s WHERE s.parent_id = c.id AND s.status = 'done')::int AS subtasks_done,
  (SELECT count(*) FROM board_card s WHERE s.parent_id = c.id)::int AS subtasks_total`;

export const toCard = (r: CardRow): BoardCard => ({
  id: r.id, projectId: r.project_id, number: r.number, kind: r.kind, doneWhen: r.done_when, nonCode: r.non_code === true, title: r.title, description: r.description, status: r.status, priority: r.priority,
  labels: json<string[]>(r.labels), assignee: json<CardAssignee | null>(r.assignee), criteria: json<Criterion[]>(r.criteria), blockedBy: json<string[]>(r.blocked_by),
  parentId: r.parent_id, links: { task: null, spec: null, ...json<Partial<CardLinks>>(r.links) } as CardLinks, budgetUsd: r.budget_usd, blockedReason: r.blocked_reason, position: r.position,
  sessionIds: json<string[]>(r.session_ids), version: r.version, createdAt: r.created_at, updatedAt: r.updated_at, doneAt: r.done_at,
});

export function toRow(r: CardRow): BoardCardRow {
  const { description: _d, criteria: _c, ...rest } = toCard(r);
  return { ...rest, criteriaDone: r.criteria_done ?? 0, criteriaTotal: r.criteria_total ?? 0, subtasksDone: r.subtasks_done ?? 0, subtasksTotal: r.subtasks_total ?? 0, blocked: r.blocked === true };
}
