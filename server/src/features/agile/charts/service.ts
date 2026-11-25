import type { RoundProgress, WorkReports } from '../../../../../contracts/agile-charts.ts';
import type { ReviewQueue } from '../../../../../contracts/agile.ts';
import type { Iteration, IterationChange } from '../../../../../contracts/iterations.ts';
import type { IterationReview } from '../../../../../contracts/rituals.ts';
import type { AgileConfig } from '../../../shared/config/agile.ts';
import { HttpError } from '../../../shared/http.ts';
import { DAY_MS } from '../../../shared/time.ts';
import type { BoardReader } from '../../board/index.ts';
import { velocityOf, type Worked } from '../estimate/velocity.ts';
import { buildEstimateRows } from './estimate-rows.ts';
import { roundPeriods, weekPeriods } from './periods.ts';
import { buildProgress } from './progress.ts';
import { buildQueueHistory } from './queue-history.ts';
import { buildTimeSplit } from './time-split.ts';

export interface ChartsDeps {
  trail: (projectId: string) => ReturnType<BoardReader['estimateTrail']>;
  worked: (projectId: string) => Promise<Worked[]>;
  records: (projectId: string, only: readonly string[]) => ReturnType<BoardReader['work']>;
  iterations: { enabled(projectId: string): boolean; list(projectId: string): Promise<Iteration[]>; find(projectId: string, id: string): Promise<Iteration | null>; changesOf(id: string): Promise<IterationChange[]> };
  review: (projectId: string, iterationId: string) => Promise<IterationReview>;
  queue: (projectId: string) => Promise<ReviewQueue>;
  config: Pick<AgileConfig, 'agileVelocityDays' | 'agileReportPeriods' | 'agileReportCards' | 'agileReportMaxPoints'>;
  zone: () => string;
  now?: () => number;
}

export class ChartsService {
  private readonly d: ChartsDeps;
  constructor(d: ChartsDeps) { this.d = d; }
  private now() { return (this.d.now ?? Date.now)(); }

  async progress(projectId: string, iterationId: string): Promise<RoundProgress> {
    if (!this.d.iterations.enabled(projectId)) throw new HttpError('Iterations are off for this project.', 404);
    const it = await this.d.iterations.find(projectId, iterationId);
    if (!it) throw new HttpError('No such iteration in this project.', 404);
    return buildProgress({ iteration: it, changes: await this.d.iterations.changesOf(it.id), records: await this.d.records(projectId, it.cardIds), zone: this.d.zone(), now: this.now() });
  }

  async reports(projectId: string, periods?: number): Promise<WorkReports> {
    const { config } = this.d;
    const now = this.now();
    const zone = this.d.zone();
    const count = Math.min(Math.max(1, periods ?? config.agileReportPeriods), config.agileReportPeriods);
    const worked = await this.d.worked(projectId);
    const rounds = this.d.iterations.enabled(projectId);
    const all = rounds ? (await this.d.iterations.list(projectId)).filter((i) => i.state !== 'planned') : [];
    const shown = all.sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt)).slice(-count);
    const reviewed = await Promise.all(shown.map(async (iteration) => ({ iteration, review: await this.d.review(projectId, iteration.id) })));
    const list = rounds && shown.length > 0 ? roundPeriods(reviewed, now, zone) : weekPeriods(worked, count, now, zone);
    const by = rounds && shown.length > 0 ? 'round' : 'week';
    const from = Date.parse(list[0]?.from ?? new Date(now - config.agileVelocityDays * DAY_MS).toISOString());
    const windowFrom = Math.min(from, now - config.agileVelocityDays * DAY_MS);
    const queue = await this.d.queue(projectId);
    return {
      by, periods: list,
      queue: buildQueueHistory(worked.map((w) => w.rec), now - config.agileVelocityDays * DAY_MS, now, queue.limit, config.agileReportMaxPoints),
      estimates: buildEstimateRows(worked, await this.d.trail(projectId), windowFrom, now, config.agileReportCards),
      time: buildTimeSplit(worked, windowFrom, now),
      velocity: velocityOf(worked, now - config.agileVelocityDays * DAY_MS, now),
    };
  }
}
