import { CARD_STATUSES, type CardStatus } from '../../../../contracts/board.ts';
import type { EpicRollup, EpicState } from '../../../../contracts/agile.ts';
import type { RollupInputs } from '../board/index.ts';

const stateOf = (children: RollupInputs['children'], byStatus: Record<CardStatus, number>): EpicState => {
  if (!children.length) return 'empty';
  if (children.every((c) => c.status === 'done')) return 'ready-to-close';
  const moving = byStatus.in_progress + byStatus.in_review > 0;
  return !moving && children.filter((c) => c.status !== 'done').every((c) => c.blocked) ? 'blocked' : 'open';
};

export function rollup({ epic, children, runs }: RollupInputs, now: number, specTitle: string | null): EpicRollup {
  const byStatus = Object.fromEntries(CARD_STATUSES.map((s) => [s, children.filter((c) => c.status === s).length])) as Record<CardStatus, number>;
  const waiting = children.filter((c) => c.status === 'in_review').map((c) => now - Date.parse(c.updatedAt));
  return {
    epicId: epic.id, number: epic.number, title: epic.title, status: epic.status,
    cards: { total: children.length, byStatus },
    criteria: { met: children.reduce((n, c) => n + c.criteriaDone, 0), total: children.reduce((n, c) => n + c.criteriaTotal, 0) },
    review: { waiting: waiting.length, oldestWaitingMs: waiting.length ? Math.max(...waiting) : null },
    spend: { usd: runs.reduce((n, r) => n + (r.costUsd ?? 0), 0), unknownRuns: runs.filter((r) => r.costUsd === null).length, estimateUsd: null },
    state: stateOf(children, byStatus),
    specTitle,
  };
}
