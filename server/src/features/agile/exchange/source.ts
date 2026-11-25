import { WORK_SCHEMA, type CsvColumn, type Mapping } from '../../../../../contracts/exchange.ts';
import { HttpError } from '../../../shared/http.ts';
import { unguardCell, type ParsedCsv } from './csv.ts';
import { headerKey, splitList } from './mapping.ts';

export interface SourceRow {
  row: number; id: string; kind: string; title: string; description: string; status: string; priority: string;
  labels: string[]; assignee: string; parent: string; blockedBy: string[]; estimateUsd: string; budgetUsd: string;
  criteria: { text: string; state: 'open' | 'met' | 'unmet' }[]; externalId: string; externalUrl: string; externalSource: string;
}

const blank = (row: number): SourceRow => ({ row, id: '', kind: '', title: '', description: '', status: '', priority: '', labels: [], assignee: '', parent: '', blockedBy: [], estimateUsd: '', budgetUsd: '', criteria: [], externalId: '', externalUrl: '', externalSource: '' });

export function fromCsv(csv: ParsedCsv, mapping: Mapping): SourceRow[] {
  const column = new Map<CsvColumn, number>();
  csv.header.forEach((h, i) => {
    const field = mapping.fields[headerKey(h)] as CsvColumn | undefined;
    if (field && !column.has(field)) column.set(field, i);
  });
  if (!column.has('title')) throw new HttpError('No column is mapped to title. Map one in the preview, or add a title column.');
  return csv.rows.map((cells, n) => {
    const cell = (f: CsvColumn) => { const i = column.get(f); return i === undefined ? '' : unguardCell(cells[i] ?? ''); };
    const r = blank(n + 2);
    r.id = cell('id'); r.kind = cell('kind'); r.title = cell('title'); r.description = cell('description'); r.status = cell('status'); r.priority = cell('priority');
    r.labels = splitList(cell('labels'), mapping.split.labels); r.assignee = cell('assignee'); r.parent = cell('parent');
    r.blockedBy = splitList(cell('blocked_by'), mapping.split.labels);
    r.estimateUsd = cell('estimate_usd'); r.budgetUsd = cell('budget_usd');
    r.criteria = splitList(cell('criteria'), mapping.split.criteria).map((text) => ({ text, state: 'open' as const }));
    r.externalId = cell('external_id'); r.externalUrl = cell('external_url');
    return r;
  });
}

const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export function fromJson(text: string, maxRows: number): SourceRow[] {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new HttpError('The file is not valid JSON.'); }
  const file = obj(parsed);
  if (file.schema !== WORK_SCHEMA) throw new HttpError(`The file's schema must be ${WORK_SCHEMA}.`);
  const epics = Array.isArray(file.epics) ? file.epics : [];
  const work = Array.isArray(file.cards) ? file.cards : [];
  if (epics.length + work.length > maxRows) throw new HttpError(`This file has more than ${maxRows} items.`, 413);
  const states = ['open', 'met', 'unmet'] as const;
  return [...epics.map((x) => ['epic', x] as const), ...work.map((x) => ['card', x] as const)].map(([kind, raw], n) => {
    const x = obj(raw);
    const r = blank(n + 1);
    r.kind = kind; r.id = str(x.id); r.title = str(x.title); r.description = str(x.description);
    r.status = str(x.status) || 'todo';
    r.priority = str(x.priority); r.labels = list(x.labels); r.parent = str(x.parentId); r.blockedBy = list(x.blockedBy);
    r.criteria = (Array.isArray(x.criteria) ? x.criteria : []).map(obj).map((c) => ({ text: str(c.text), state: (states as readonly string[]).includes(str(c.state)) ? (str(c.state) as 'open' | 'met' | 'unmet') : 'open' })).filter((c) => c.text);
    const est = obj(x.estimate);
    r.estimateUsd = est.usd === undefined ? '' : str(est.usd);
    const ext = obj(x.external);
    r.externalId = str(ext.id); r.externalUrl = str(ext.url); r.externalSource = str(ext.source);
    return r;
  });
}
