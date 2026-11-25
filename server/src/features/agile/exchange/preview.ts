import type { CardPriority, CardStatus, NewCard } from '../../../../../contracts/board.ts';
import type { ImportDuplicate, ImportSkip, Mapping } from '../../../../../contracts/exchange.ts';
import type { AgileConfig } from '../../../shared/config/agile.ts';
import type { BoardConfig } from '../../../shared/config/board.ts';
import { HttpError } from '../../../shared/http.ts';
import { cleanId, cleanText, cleanUrl } from './clean.ts';
import { lookup } from './mapping.ts';
import type { SourceRow } from './source.ts';

export type PlanLimits = Pick<BoardConfig, 'boardTitleChars' | 'boardLabelChars' | 'boardLabelsMax' | 'boardCriterionChars' | 'boardCriteriaMax' | 'boardBlockersMax' | 'boardCardLimit'> & Pick<AgileConfig, 'agileImportTextChars' | 'agileImportMaxRows'>;

export interface PlannedCard {
  key: string | null; card: NewCard;
  parentKey: string | null; blockedKeys: string[]; blockedIds: string[];
  estimateUsd: number | null; external: { id: string; url: string | null; source: string | null } | null;
}
export interface PlannedUpdate { externalId: string; cardId: string; patch: { title: string; description: string; priority: CardPriority; labels: string[] } }
export interface Plan { epics: PlannedCard[]; work: PlannedCard[]; updates: PlannedUpdate[] }

export interface Existing {
  held: number;
  byNumber: Map<number, { id: string }>;
  byExternal: Map<string, { cardId: string; number: number; title: string; description: string; priority: CardPriority; labels: string[] }>;
}

export interface Planned { plan: Plan; skipped: ImportSkip[]; warnings: string[]; duplicates: ImportDuplicate[]; truncated: number; asReview: number }

const CLAMP: Partial<Record<CardStatus, CardStatus>> = { done: 'in_review', in_progress: 'todo' };
const sameList = (a: string[], b: string[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

function cyclic(nodes: Map<string, string[]>): Set<string> {
  const inCycle = new Set<string>();
  for (const start of nodes.keys()) {
    const seen = new Set<string>();
    const stack = [...(nodes.get(start) ?? [])];
    while (stack.length) {
      const n = stack.pop()!;
      if (n === start) { inCycle.add(start); break; }
      if (seen.has(n)) continue;
      seen.add(n);
      stack.push(...(nodes.get(n) ?? []));
    }
  }
  return inCycle;
}

type Candidate = PlannedCard & { row: number; kind: 'epic' | 'card'; parentRef: string; blockedRefs: string[] };

export function planImport(rows: SourceRow[], mapping: Mapping, lim: PlanLimits, existing: Existing, validate: (card: unknown) => NewCard): Planned {
  const skipped: ImportSkip[] = [];
  const warnings: string[] = [];
  const duplicates: ImportDuplicate[] = [];
  const updates: PlannedUpdate[] = [];
  let truncated = 0;
  const skip = (row: number, code: ImportSkip['code'], text: string) => { skipped.push({ row, code, text }); };
  const warn = (row: number, text: string) => { if (warnings.length < lim.agileImportMaxRows) warnings.push(`Row ${row}: ${text}`); };
  const keep = (c: { clipped: boolean }) => { if (c.clipped) truncated++; };
  const shown = (v: string) => cleanText(v, lim.boardLabelChars, false).text;

  const candidates: Candidate[] = [];
  const keys = new Set<string>();
  const externalsSeen = new Set<string>();

  for (const r of rows) {
    const title = cleanText(r.title, lim.boardTitleChars, false);
    if (!title.text) { skip(r.row, 'no-title', 'This row has no title.'); continue; }
    keep(title);
    const id = r.id.trim() ? cleanId(r.id, lim.boardLabelChars) : null;
    if (r.id.trim() && !id) { skip(r.row, 'bad-field', 'The id has characters or a length that is not allowed.'); continue; }
    if (id && keys.has(id)) { skip(r.row, 'bad-field', `The id ${id} is used twice in this file.`); continue; }
    const kindWord = r.kind.trim().toLowerCase();
    if (kindWord && kindWord !== 'card' && kindWord !== 'epic') { skip(r.row, 'bad-field', 'The kind must be card or epic.'); continue; }
    const kind = kindWord === 'epic' ? 'epic' : 'card';
    const raw = r.status.trim() ? lookup(mapping.status, r.status) : 'todo';
    if (!raw) { skip(r.row, 'bad-status', `The status "${shown(r.status)}" is not in the mapping. Map it in the preview.`); continue; }
    const status = CLAMP[raw] ?? raw;
    let priority: CardPriority = 'none';
    if (r.priority.trim()) {
      const p = lookup(mapping.priority, r.priority);
      if (p) priority = p; else warn(r.row, `The priority "${shown(r.priority)}" is not in the mapping; it was left as none.`);
    }
    const description = cleanText(r.description, lim.agileImportTextChars, true);
    keep(description);
    const labels: string[] = [];
    for (const l of [...r.labels, ...(r.assignee.trim() ? [`assignee:${r.assignee}`] : [])]) {
      const c = cleanText(l, lim.boardLabelChars, false);
      if (!c.text || c.clipped) { warn(r.row, 'A label was empty or too long and was left out.'); continue; }
      labels.push(c.text);
    }
    const unique = [...new Set(labels)];
    if (unique.length > lim.boardLabelsMax) { skip(r.row, 'too-long', `This row has more than ${lim.boardLabelsMax} labels.`); continue; }
    if (r.criteria.length > lim.boardCriteriaMax || r.blockedBy.length > lim.boardBlockersMax) { skip(r.row, 'too-long', 'This row has too many criteria or blockers.'); continue; }
    const criteria = r.criteria.flatMap((c) => { const t = cleanText(c.text, lim.boardCriterionChars, false); keep(t); return t.text ? [{ text: t.text, state: c.state }] : []; });
    const amount = (v: string, what: string): number | null => {
      if (!v.trim()) return null;
      const n = Number(v);
      if (Number.isFinite(n) && n >= 0) return n;
      warn(r.row, `${what} is not a number, 0 or more; it was left out.`);
      return null;
    };
    let estimateUsd = amount(r.estimateUsd, 'estimate_usd');
    let budgetUsd = amount(r.budgetUsd, 'budget_usd');
    if (kind === 'epic' && (estimateUsd !== null || budgetUsd !== null)) { warn(r.row, 'An epic has no estimate or budget; those were left out.'); estimateUsd = null; budgetUsd = null; }
    const extId = r.externalId.trim() ? cleanId(r.externalId, lim.boardLabelChars) : null;
    if (r.externalId.trim() && !extId) warn(r.row, 'The external id has characters or a length that is not allowed; it was left out.');
    const url = extId && r.externalUrl.trim() ? cleanUrl(r.externalUrl, lim.agileImportTextChars) : null;
    if (extId && r.externalUrl.trim() && !url) warn(r.row, 'The external link is not a plain http or https address; it was left out.');
    const source = extId && r.externalSource.trim() ? shown(r.externalSource) || null : null;

    if (extId) {
      if (externalsSeen.has(extId)) { skip(r.row, 'bad-field', `The external id ${extId} is used twice in this file.`); continue; }
      externalsSeen.add(extId);
      const held = existing.byExternal.get(extId);
      if (held) {
        const diff = [
          ...(held.title !== title.text ? ['title'] : []), ...(held.description !== description.text ? ['description'] : []),
          ...(held.priority !== priority ? ['priority'] : []), ...(!sameList(held.labels, unique) ? ['labels'] : []),
        ];
        duplicates.push({ externalId: extId, cardId: held.cardId, cardNumber: held.number, title: held.title, diff });
        if (diff.length) updates.push({ externalId: extId, cardId: held.cardId, patch: { title: title.text, description: description.text, priority, labels: unique } });
        continue;
      }
    }
    let card: NewCard;
    try {
      card = validate({ title: title.text, description: description.text, status, priority, labels: unique, kind, criteria, ...(budgetUsd === null ? {} : { budgetUsd }) });
    } catch (e) {
      if (e instanceof HttpError) { skip(r.row, 'bad-field', e.message); continue; }
      throw e;
    }
    if (id) keys.add(id);
    candidates.push({ row: r.row, kind, key: id, card, parentKey: null, blockedKeys: [], blockedIds: [], estimateUsd, external: extId ? { id: extId, url, source } : null, parentRef: r.parent.trim(), blockedRefs: r.blockedBy });
  }

  const numbered = (ref: string) => (/^\d{1,9}$/.test(ref) ? existing.byNumber.get(Number(ref)) : undefined);
  const byKey = new Map(candidates.filter((c) => c.key).map((c) => [c.key!, c]));
  const dropped = new Set<Candidate>();

  for (const c of candidates) {
    if (c.parentRef) {
      const inFile = byKey.get(c.parentRef);
      const held = numbered(c.parentRef);
      if (c.kind === 'epic') warn(c.row, 'An epic has no parent; it was left out.');
      else if (inFile && inFile.kind === 'epic') c.parentKey = inFile.key;
      else if (!inFile && held) c.card = { ...c.card, parentId: held.id };
      else { skip(c.row, 'parent-missing', `The parent "${shown(c.parentRef)}" is not an epic of this file or an existing card number.`); dropped.add(c); continue; }
    }
    for (const ref of c.blockedRefs) {
      const inFile = byKey.get(ref);
      const held = numbered(ref);
      if (inFile && inFile !== c) c.blockedKeys.push(ref);
      else if (!inFile && held) c.blockedIds.push(held.id);
      else warn(c.row, `The blocker "${shown(ref)}" was not found; it was left out.`);
    }
  }

  const edges = new Map(candidates.filter((c) => c.key && !dropped.has(c)).map((c) => [c.key!, c.blockedKeys]));
  for (const key of cyclic(edges)) {
    const c = byKey.get(key)!;
    skip(c.row, 'cycle', 'This row is part of a blocked_by cycle, so none of the rows in the cycle were imported.');
    dropped.add(c);
  }
  const gone = new Set([...dropped].flatMap((c) => (c.key ? [c.key] : [])));
  const survivors = candidates.filter((c) => !dropped.has(c)).filter((c) => {
    if (!c.parentKey || !gone.has(c.parentKey)) return true;
    skip(c.row, 'parent-missing', 'The parent epic was not imported.');
    if (c.key) gone.add(c.key);
    return false;
  });
  for (const c of survivors) c.blockedKeys = c.blockedKeys.filter((k) => !gone.has(k));

  const ordered = [...survivors.filter((c) => c.kind === 'epic'), ...survivors.filter((c) => c.kind === 'card')];
  const room = Math.max(0, lim.boardCardLimit - existing.held);
  for (const c of ordered.slice(room)) skip(c.row, 'over-limit', `A board holds at most ${lim.boardCardLimit} cards.`);
  const kept = ordered.slice(0, room);
  const strip = ({ row: _r, kind: _k, parentRef: _p, blockedRefs: _b, ...planned }: Candidate): PlannedCard => planned;
  const plan: Plan = { epics: kept.filter((c) => c.kind === 'epic').map(strip), work: kept.filter((c) => c.kind === 'card').map(strip), updates };
  skipped.sort((a, b) => a.row - b.row);
  return { plan, skipped, warnings, duplicates, truncated, asReview: kept.filter((c) => c.card.status === 'in_review').length };
}
