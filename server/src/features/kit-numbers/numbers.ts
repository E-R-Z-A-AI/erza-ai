import fs from 'node:fs';
import type { KitNumbers, KitNumbersResponse, SessionCost } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { hasKitNumbers, isoDay, metricsReport, type KitReport } from './commands.ts';
import type { CostLedger, SessionPlaces } from './cost.ts';
import { waitingProposals } from './proposals.ts';

export interface NumbersProject { id: string; name: string; path: string }

const OLDER = 'The kit here is older than 2.0, which records no numbers. Update the kit to see them.';

// Per project: what the kit's own metrics report says, and what ccusage says the sessions in it cost.
export class KitNumbersService {
  private readonly config: Config;
  private readonly projects: () => NumbersProject[];
  private readonly ledger: CostLedger;
  private readonly places: SessionPlaces;
  private readonly reports = new Map<string, { at: number; since: string; report: KitReport | null; problem: string | null }>();

  constructor(config: Config, projects: () => NumbersProject[], ledger: CostLedger, places: SessionPlaces) {
    this.config = config;
    this.projects = projects;
    this.ledger = ledger;
    this.places = places;
  }

  async report(project: NumbersProject, fresh = false): Promise<{ since: string; report: KitReport | null; problem: string | null }> {
    const since = isoDay(this.config.kitNumbersDays);
    const kept = this.reports.get(project.id);
    if (!fresh && kept && kept.since === since && Date.now() - kept.at < this.config.kitNumbersCacheMs) return kept;
    const value = !fs.existsSync(project.path) ? { since, report: null, problem: 'The project folder is gone.' }
      : !hasKitNumbers(project.path) ? { since, report: null, problem: OLDER }
        : await metricsReport(this.config, project.path, since).then((report) => ({ since, report, problem: null }), (e: Error) => ({ since, report: null, problem: e.message }));
    this.reports.set(project.id, { at: Date.now(), ...value });
    return value;
  }

  async costOf(projectId: string, fresh = false): Promise<SessionCost[]> {
    const reading = await this.ledger.read(fresh);
    const places = this.places.assign(reading.sessions, this.projects());
    return reading.sessions.filter((s) => places.get(s.id) === projectId);
  }

  async all(fresh = false, projectId?: string): Promise<KitNumbersResponse> {
    const every = this.projects();
    const projects = projectId ? every.filter((p) => p.id === projectId) : every;
    const [reading, reports] = await Promise.all([this.ledger.read(fresh), Promise.all(projects.map((p) => this.report(p, fresh)))]);
    const places = this.places.assign(reading.sessions, every);
    const rows: KitNumbers[] = projects.map((p, i) => {
      const sessions = reading.sessions.filter((s) => places.get(s.id) === p.id).sort((a, b) => b.lastActivity.localeCompare(a.lastActivity));
      const { since, report, problem } = reports[i];
      return {
        projectId: p.id, projectName: p.name, since: report ? since : null, problem: problem === OLDER ? null : problem, olderKit: problem === OLDER,
        events: report?.events ?? null, git: report?.git ?? null, baseline: report?.baseline ?? null,
        proposalsWaiting: waitingProposals(p.id, p.path, this.config.fileLimitChars).length,
        cost: { sessions, totalUsd: Number(sessions.reduce((n, s) => n + s.costUsd, 0).toFixed(2)) },
      };
    });
    // Projects the kit says nothing about and no session ran in have nothing to show.
    const shown = rows.filter((r) => r.events || r.cost.sessions.length || r.problem);
    return { projects: shown, costFrom: reading.from, costProblem: reading.problem, costAt: reading.at, unassignedSessions: reading.sessions.filter((s) => !places.has(s.id)).length };
  }
}
