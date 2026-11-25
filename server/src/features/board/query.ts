import type { BoardQuery, CardSort } from '../../../../contracts/board.ts';
import type { Scope } from '../access/index.ts';

const escapeLike = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

// Every value is a bound parameter; the only text spliced in is a fixed column or sort expression.
export function where(scope: Scope, projectId: string, q: BoardQuery, withStatus: boolean): { sql: string; params: unknown[] } {
  const params: unknown[] = [scope.kind, scope.id, projectId];
  const add = (value: unknown) => `$${params.push(value)}`;
  const clauses = ['c.scope_kind = $1', 'c.scope_id = $2', 'c.project_id = $3'];
  if (withStatus && q.status?.length) clauses.push(`c.status = ANY(${add(q.status)}::text[])`);
  if (q.priority?.length) clauses.push(`c.priority = ANY(${add(q.priority)}::text[])`);
  if (q.label) clauses.push(`c.labels @> ${add(JSON.stringify([q.label]))}::jsonb`);
  if (q.assignee === 'person') clauses.push("c.assignee->>'kind' = 'person'");
  else if (q.assignee?.startsWith('persona:')) clauses.push(`c.assignee->>'kind' = 'persona' AND c.assignee->>'personaId' = ${add(q.assignee.slice('persona:'.length))}`);
  else if (q.assignee?.startsWith('agent:')) clauses.push(`c.assignee->>'kind' = 'agent' AND c.assignee->>'profileId' = ${add(q.assignee.slice('agent:'.length))}`);
  else if (q.assignee) clauses.push('FALSE');
  if (q.parent === 'none') clauses.push('c.parent_id IS NULL');
  else if (q.parent) clauses.push(`c.parent_id = ${add(q.parent)}`);
  if (q.blocked !== undefined) clauses.push(`${q.blocked ? '' : 'NOT '}EXISTS (SELECT 1 FROM board_dependency d JOIN board_card b ON b.id = d.blocked_by WHERE d.card_id = c.id AND b.status <> 'done')`);
  if (q.q) { const like = add(`%${escapeLike(q.q)}%`); clauses.push(`(c.title ILIKE ${like} ESCAPE '\\' OR c.description ILIKE ${like} ESCAPE '\\')`); }
  return { sql: clauses.join(' AND '), params };
}

const ORDER: Record<CardSort, string> = {
  position: 'c.position, c.number',
  priority: "CASE c.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END, c.position, c.number",
  updated: 'c.updated_at DESC, c.number DESC',
  number: 'c.number',
};
export const orderBy = (sort: CardSort | undefined): string => ORDER[sort ?? 'position'];
