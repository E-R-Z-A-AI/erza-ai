import type { BoardCard } from '../../../../../contracts/board.ts';
import type { CardEstimate } from '../../../../../contracts/estimate.ts';
import { CSV_COLUMNS, WORK_SCHEMA, type ExchangeFormat, type WorkFile, type WorkItem } from '../../../../../contracts/exchange.ts';
import { writeCsv } from './csv.ts';
import { DEFAULT_MAPPING, joinList } from './mapping.ts';

export interface ExportInput {
  project: { name: string; prefix: string };
  items: BoardCard[];
  estimates: Map<string, CardEstimate>;
  externals: Map<string, { extId: string; url: string | null; source: string | null }>;
  comments: Map<string, { at: string; text: string }[]> | null;
  now: string;
}

export interface Exported { body: string; contentType: string; extension: string; count: number }

const itemOf = (card: BoardCard, i: ExportInput, numberOf: Map<string, number>): WorkItem => {
  const est = i.estimates.get(card.id);
  const ext = i.externals.get(card.id);
  const comments = i.comments?.get(card.id);
  return {
    id: String(card.number), title: card.title, ...(card.description ? { description: card.description } : {}), status: card.status, priority: card.priority, labels: card.labels,
    ...(card.parentId && numberOf.has(card.parentId) ? { parentId: String(numberOf.get(card.parentId)) } : {}),
    ...(card.blockedBy.length ? { blockedBy: card.blockedBy.flatMap((b) => (numberOf.has(b) ? [String(numberOf.get(b))] : [])) } : {}),
    ...(card.criteria.length ? { criteria: card.criteria.map((c) => ({ text: c.text, state: c.state })) } : {}),
    ...(est ? { estimate: { usd: est.usd, ...(est.minutes === null ? {} : { minutes: est.minutes }) } } : {}),
    ...(ext ? { external: { id: ext.extId, ...(ext.url ? { url: ext.url } : {}), ...(ext.source ? { source: ext.source } : {}) } } : {}),
    ...(comments?.length ? { comments } : {}),
  };
};

export function buildExport(format: ExchangeFormat, i: ExportInput): Exported {
  const numberOf = new Map(i.items.map((c) => [c.id, c.number]));
  const ordered = [...i.items].sort((a, b) => a.number - b.number);
  if (format === 'json') {
    const file: WorkFile = {
      schema: WORK_SCHEMA, exportedAt: i.now, project: i.project,
      epics: ordered.filter((c) => c.kind === 'epic').map((c) => itemOf(c, i, numberOf)),
      cards: ordered.filter((c) => c.kind === 'card').map((c) => itemOf(c, i, numberOf)),
    };
    return { body: JSON.stringify(file, null, 2), contentType: 'application/json; charset=utf-8', extension: 'json', count: ordered.length };
  }
  const { labels: ls, criteria: cs } = DEFAULT_MAPPING.split;
  const rows = ordered.map((c) => {
    const it = itemOf(c, i, numberOf);
    const cell: Record<(typeof CSV_COLUMNS)[number], string> = {
      id: it.id, kind: c.kind, title: it.title, description: it.description ?? '', status: it.status, priority: it.priority,
      labels: joinList(it.labels, ls), assignee: '', parent: it.parentId ?? '', blocked_by: joinList(it.blockedBy ?? [], ls),
      estimate_usd: it.estimate ? String(it.estimate.usd) : '', budget_usd: c.budgetUsd === null ? '' : String(c.budgetUsd),
      criteria: joinList((it.criteria ?? []).map((x) => x.text), cs), external_id: it.external?.id ?? '', external_url: it.external?.url ?? '', iteration: '',
    };
    return CSV_COLUMNS.map((k) => cell[k]);
  });
  return { body: writeCsv(CSV_COLUMNS, rows), contentType: 'text/csv; charset=utf-8', extension: 'csv', count: ordered.length };
}
