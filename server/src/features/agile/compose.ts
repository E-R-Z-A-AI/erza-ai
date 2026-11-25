import type { BoardActor, BoardCard } from '../../../../contracts/board.ts';
import type { ProjectAgile } from '../../../../contracts/iterations.ts';
import type { Audit } from '../../shared/audit.ts';
import type { AgileConfig } from '../../shared/config/agile.ts';
import type { BoardConfig } from '../../shared/config/board.ts';
import type { DatabaseProviders } from '../../shared/infrastructure/database/index.ts';
import type { Board, WorkExchangePort } from '../board/index.ts';
import type { EventBus } from '../events/index.ts';
import { Capacity } from './capacity.ts';
import { AgileDb } from './db.ts';
import { modelEstimator, type EstimateModel } from './estimate/model-estimator.ts';
import { EstimateService } from './estimate/service.ts';
import { EstimateStore } from './estimate/store.ts';
import { ConnectorPush, ExchangeService, ExchangeStore, type PushCalls } from './exchange/index.ts';
import { IterationService } from './iterations/service.ts';
import { IterationStore } from './iterations/store.ts';
import { settingsOf } from './settings.ts';

export interface AgileCoreDeps {
  board: Board; databases: DatabaseProviders; config: AgileConfig & BoardConfig; audit: Audit; events: EventBus;
  projectAgile: (projectId: string) => ProjectAgile | undefined;
  model: EstimateModel;
  waitingSince: (sessionId: string) => string | null;
  // The board's own card reads and writes, handed in so this feature never reaches the card store.
  card: (projectId: string, cardId: string) => Promise<BoardCard | null>;
  setBudget: (card: BoardCard, usd: number) => Promise<void>;
  project: (projectId: string) => { name: string; prefix: string };
  exchangeBoard: WorkExchangePort;
  services?: PushCalls;
}

const PERSON: BoardActor = { kind: 'person' };

// What the agile routes, the start check and the scheduler tick share: stores, the two services and the per-project settings.
export function createAgile({ board, databases, config, audit, events, projectAgile, model, card, setBudget, waitingSince, project, services, exchangeBoard }: AgileCoreDeps) {
  const db = new AgileDb(databases);
  const estimateStore = new EstimateStore(db);
  const settings = (projectId: string) => settingsOf(projectAgile(projectId), config);
  const estimates = new EstimateService({
    reader: board.reader, store: estimateStore, config,
    estimator: modelEstimator({ model, prompt: config.agileEstimatePrompt, maxUsd: config.agileEstimateMaxUsd, timeoutMs: config.agileEstimateTimeoutMs, textChars: config.agileEstimateTextChars, labelChars: config.agileSpecTitleChars }),
    card,
    defaultBudget: async (projectId, cardId, usd) => {
      const found = await card(projectId, cardId);
      if (found && found.budgetUsd === null) await setBudget(found, usd);
    },
    note: async (_projectId, cardId, data) => { await board.activity.add(cardId, PERSON, 'field', null, data); },
  });
  const iterations = new IterationService({ store: new IterationStore(db), estimates: estimateStore, reader: board.reader, audit, config, enabled: (id) => settings(id).iterations, emit: (e) => events.emit(e) });
  const capacity = new Capacity({ reader: board.reader, config, limitFor: (projectId) => projectAgile(projectId)?.reviewLimit, ceiling: (projectId) => iterations.ceiling(projectId), waitingSince });
  const exchange = new ExchangeService({ board: exchangeBoard, db, store: new ExchangeStore(db), estimates: estimateStore, config, audit, project });
  const push = new ConnectorPush({ calls: services, config, audit });
  events.on((e) => { if (e.name === 'project-removed') void db.forget(e.projectId).catch(() => {}); });
  return { estimates, iterations, capacity, exchange, push, settings, db, limitFor: (projectId: string) => projectAgile(projectId)?.reviewLimit, tick: () => { void exchange.purge().catch(() => {}); return iterations.endDue(); } };
}

export type Agile = ReturnType<typeof createAgile>;
