import { TASK_KINDS, WORK_SIZES, type CatalogEntry, type OutcomeSignal, type ReportCell, type RoutingPolicy, type RoutingReport, type TaskKind, type WorkSize } from '../../../../../contracts/api.ts';
import type { Config } from '../../../shared/config.ts';
import { entryFor } from '../executors/candidates.ts';
import type { OutcomeRow, TaskLogRow } from '../task-log.ts';

const REWORK: ReadonlySet<OutcomeSignal> = new Set(['checker-unmet', 'gate-blocked', 'review-rejected', 'reopened', 'person-retry']);
const DAY_MS = 86_400_000;
const NOTE = 'Dollars are what the agent reports, which for a subscription is an API-equivalent figure, not what you pay. The saving is an upper bound: a larger model can finish in fewer tokens.';

export interface ReportInput { rows: TaskLogRow[]; outcomes: OutcomeRow[]; config: Config; policy: RoutingPolicy; catalog: CatalogEntry[]; projectId: string | null; days: number; now?: number }

interface Item { id: string; kind: TaskKind; size: WorkSize; tier: string | null; usd: number | null; signals: Set<OutcomeSignal>; attempts: number }

const ratio = (n: number, d: number): number | null => (d > 0 ? n / d : null);
const median = (xs: number[]): number | null => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };

function priceCost(catalog: CatalogEntry[], model: string | null, row: TaskLogRow): number | null {
  const price = entryFor(catalog, model)?.price;
  if (!price || price.inPerM == null || price.outPerM == null || row.inputTokens === null || row.outputTokens === null) return null;
  return (row.inputTokens * price.inPerM + row.outputTokens * price.outPerM) / 1_000_000;
}

export function buildReport({ rows: all, outcomes, config, policy, catalog, projectId, days, now = Date.now() }: ReportInput): RoutingReport {
  const since = now - days * DAY_MS;
  const rows = all.filter((r) => Date.parse(r.at) >= since && (!projectId || r.projectId === projectId));
  const routed = rows.filter((r) => r.routing);
  const lastModel = new Map<string, string>();
  for (const r of all) if (r.profileId && r.model) lastModel.set(r.profileId, r.model);

  const signals = new Map<string, Set<OutcomeSignal>>();
  for (const o of outcomes) { const s = signals.get(o.sessionId) ?? new Set(); s.add(o.signal); signals.set(o.sessionId, s); }
  const items = new Map<string, Item>();
  for (const r of routed) {
    const id = r.routing!.item?.id ?? r.sessionId;
    const it = items.get(id) ?? { id, kind: r.routing!.kind, size: r.routing!.size, tier: r.routing!.tier, usd: null, signals: new Set(), attempts: 0 };
    it.usd = r.costUsd === null ? it.usd : (it.usd ?? 0) + r.costUsd;
    for (const s of signals.get(r.sessionId) ?? []) it.signals.add(s);
    it.attempts = Math.max(it.attempts, r.routing!.attempt);
    items.set(id, it);
  }
  const list = [...items.values()];
  const reworked = list.filter((i) => [...i.signals].some((s) => REWORK.has(s)));
  const approved = list.filter((i) => i.signals.has('approved'));
  const firstPass = approved.filter((i) => ![...i.signals].some((s) => REWORK.has(s)));
  const finished = new Set([...reworked, ...approved]);
  const reviewMinutes = approved.reduce((sum, i) => sum + policy.reviewMinutes[i.size] * (1 + [...i.signals].filter((s) => REWORK.has(s)).length), 0);
  const priced = rows.filter((r) => r.costUsd !== null);
  const cost = priced.length ? priced.reduce((s, r) => s + r.costUsd!, 0) : null;
  const rate = config.routingPersonUsdPerHour;
  const turnsStarted = rows.filter((r) => r.failureKind !== 'start').length;
  const work = rows.filter((r) => r.failureKind === 'work').length;

  let legacyUsd = 0;
  let saved = 0;
  let covered = 0;
  for (const r of routed) {
    const legacyModel = r.routing!.legacyModel ?? (r.routing!.legacy ? lastModel.get(r.routing!.legacy) ?? null : null);
    const was = priceCost(catalog, legacyModel, r);
    if (was === null || r.costUsd === null) continue;
    covered++; legacyUsd += was; saved += was - r.costUsd;
  }
  const accuracy = median(routed.filter((r) => r.costUsd !== null && r.routing!.estimateUsd).map((r) => r.costUsd! / r.routing!.estimateUsd!));

  const cells: ReportCell[] = [];
  for (const kind of TASK_KINDS) for (const size of WORK_SIZES) for (const tier of policy.tiers) {
    const inCell = list.filter((i) => i.kind === kind && i.size === size && i.tier === tier);
    if (!inCell.length) continue;
    const done = inCell.filter((i) => finished.has(i));
    const turns = routed.filter((r) => r.routing!.kind === kind && r.routing!.size === size && r.routing!.tier === tier);
    const ok = done.filter((i) => i.signals.has('approved') && ![...i.signals].some((s) => REWORK.has(s)));
    const rw = done.filter((i) => [...i.signals].some((s) => REWORK.has(s)));
    cells.push({ kind, size, tier, rows: done.length, enough: done.length >= config.routingHistoryMin, reworkRate: ratio(rw.length, done.length), firstPassRate: ratio(ok.length, done.length), failureRate: ratio(turns.filter((t) => t.failureKind === 'work').length, turns.filter((t) => t.failureKind !== 'start').length) });
  }

  return {
    days, projectId, starts: routed.length, routed: routed.length,
    changed: routed.filter((r) => r.routing!.picked !== r.routing!.legacy || r.routing!.pickedModel !== r.routing!.legacyModel).length,
    overridden: routed.filter((r) => r.routing!.overridden).length, belowFloor: routed.filter((r) => r.routing!.belowFloor).length,
    turns: rows.length, workFailures: work, startFailures: rows.filter((r) => r.failureKind === 'start').length, workFailureRate: ratio(work, turnsStarted),
    items: list.length, approved: approved.length, firstPass: firstPass.length, reworked: reworked.length,
    firstPassRate: ratio(firstPass.length, finished.size), reworkRate: ratio(reworked.length, finished.size),
    costUsd: cost, costPerAccepted: cost !== null && approved.length ? (cost + (reviewMinutes * rate) / 60) / approved.length : null, reviewMinutes, personUsdPerHour: rate,
    escalated: list.filter((i) => i.attempts > 1).length, escalationRate: ratio(list.filter((i) => i.attempts > 1).length, list.length),
    legacyUsd: covered ? legacyUsd : null, savingAtMostUsd: covered ? saved : null, coverage: { priced: covered, total: routed.length },
    estimateAccuracy: accuracy, cells, note: NOTE,
  };
}
