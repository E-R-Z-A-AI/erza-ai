import type { AuditRow } from '../../../../../contracts/api.ts';
import type { CardReviewFlag } from '../../../../../contracts/board.ts';
import type { Config } from '../../../shared/config.ts';
import type { BoardReader } from '../../board/index.ts';
import type { EventBus } from '../../events/index.ts';
import type { Agile } from '../compose.ts';
import type { EstimateModel } from '../estimate/model-estimator.ts';
import type { Delivery } from './deliver.ts';
import { RitualFacts } from './facts.ts';
import { RitualService, type RitualDeps } from './service.ts';
import { RitualStore } from './store.ts';
import type { AgileDb } from '../db.ts';

export interface RitualWiring {
  config: Config; agile: Agile; db: AgileDb; reader: BoardReader; events: EventBus; delivery: Omit<Delivery, 'emit' | 'warn'>;
  projects: RitualDeps['projects']; project: RitualDeps['project'];
  auditRows: () => AuditRow[];
  asks: (projectId: string) => Promise<string[]>;
  lessons: (projectId: string) => string[];
  improvement: RitualDeps['improvement'];
  schedules: RitualDeps['schedules'];
  model: EstimateModel | null;
  warn: (line: string) => void;
}

const OVERRIDE = 'limit overridden';

// Rituals read the board, the review queue and the audit log, and speak only to the Inbox, the chat and the improvement queue.
export function createRituals(w: RitualWiring) {
  const { config, agile } = w;
  let flagsOf: (projectId: string, cardId: string) => Promise<CardReviewFlag[]> = async () => [];
  const facts = new RitualFacts({
    config, estimates: agile.estimates, capacity: agile.capacity, stopped: (id) => w.reader.stoppedCards(id),
    changes: (id) => agile.iterations.changesOf(id), projectName: (id) => w.project(id)?.name ?? '',
    overrides: (projectId, from, to) => w.auditRows().filter((r) => r.area === 'agile' && r.action === OVERRIDE && r.projectId === projectId && Date.parse(r.at) >= from && Date.parse(r.at) <= to).map((r) => r.detail),
    asks: w.asks, lessons: w.lessons, flags: (projectId, cardId) => flagsOf(projectId, cardId),
  });
  const service = new RitualService({
    config, store: new RitualStore(w.db), facts, iterations: agile.iterations, iterationsOn: (id) => agile.settings(id).iterations,
    delivery: { ...w.delivery, emit: (e) => w.events.emit(e), warn: w.warn },
    wording: { model: w.model, prompt: config.agileRetroPrompt, maxUsd: config.agileEstimateMaxUsd, timeoutMs: config.agileEstimateTimeoutMs, textChars: config.agileEstimateTextChars, labelChars: config.agileSpecTitleChars, maxLines: config.agileRetroItems },
    project: w.project, projects: w.projects, hasCards: async (id) => (await w.reader.work(id)).length > 0, improvement: w.improvement, schedules: w.schedules, warn: w.warn,
  });
  w.events.on((e) => {
    if (e.name === 'iteration-ended') void service.onEnded(e.projectId, e.iterationId).catch((err: Error) => w.warn(`Rituals: ${err.message}`));
  });
  return { service, useFlags: (fn: typeof flagsOf) => { flagsOf = fn; } };
}

export type Rituals = ReturnType<typeof createRituals>;
