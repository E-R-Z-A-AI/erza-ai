import type { WeeklyReport } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { runProcess } from '../../shared/process.ts';
import type { Store } from '../../shared/store.ts';
import type { ChatService } from '../models/index.ts';
import { hasKitNumbers, isoDay, metricsReport } from './commands.ts';
import type { KitNumbersService, NumbersProject } from './numbers.ts';

const FILE = 'weekly-reports.json';

// A project's week in facts, for the person only: kept in ERZA's folder and never put into an agent's context.
export class WeeklyReports {
  private readonly config: Config;
  private readonly store: Store;
  private readonly chat: () => ChatService | null;
  private readonly numbers: KitNumbersService;

  constructor(config: Config, store: Store, chat: () => ChatService | null, numbers: KitNumbersService) {
    this.config = config;
    this.store = store;
    this.chat = chat;
    this.numbers = numbers;
  }

  list(projectId?: string): WeeklyReport[] {
    const all = this.store.readJsonOrAside<WeeklyReport[]>(FILE, [], Array.isArray);
    return projectId ? all.filter((r) => r.projectId === projectId) : all;
  }

  async facts(project: NumbersProject): Promise<Record<string, unknown>> {
    const days = this.config.weeklyReportDays;
    const since = isoDay(days);
    const kit = hasKitNumbers(project.path) ? await metricsReport(this.config, project.path, since).catch((e: Error) => ({ problem: e.message })) : { problem: 'no kit 2.0 in this project' };
    const log = await runProcess('git', ['-C', project.path, 'log', '--no-merges', `--since=${since}`, '--format=%ad %s', '--date=short'], { cwd: project.path, timeoutMs: this.config.diagnosticTimeoutMs, outputLimitChars: this.config.kitDraftLogChars });
    const sessions = await this.numbers.costOf(project.id).catch(() => null);
    return {
      project: project.name, from: since, to: isoDay(0), days,
      commits: log.outcome === 'exited' && log.exitCode === 0 ? log.stdout.split('\n').map((l) => l.trim()).filter(Boolean) : null,
      kit,
      agentSessions: sessions ? { count: sessions.length, costUsd: Number(sessions.reduce((n, s) => n + s.costUsd, 0).toFixed(2)), outputTokens: sessions.reduce((n, s) => n + s.outputTokens, 0) } : null,
    };
  }

  async write(project: NumbersProject): Promise<WeeklyReport> {
    const chat = this.chat();
    if (!chat) throw new Error('No chat model is set up; set one under Models to write weekly reports.');
    const facts = await this.facts(project);
    const text = (await chat.complete([{ role: 'system', content: this.config.weeklyReportPrompt }, { role: 'user', content: JSON.stringify(facts, null, 1) }], { maxTokens: this.config.weeklyReportMaxTokens })).trim();
    if (!text) throw new Error('The chat model wrote nothing.');
    const report: WeeklyReport = { projectId: project.id, projectName: project.name, week: String(facts.from), writtenAt: new Date().toISOString(), model: chat.id, text };
    const others = this.list().filter((r) => r.projectId !== project.id);
    const own = [report, ...this.list(project.id)].slice(0, this.config.weeklyReportKeep);
    this.store.writeJson(FILE, [...own, ...others].sort((a, b) => b.writtenAt.localeCompare(a.writtenAt)));
    return report;
  }

  forgetProject(projectId: string): void { this.store.writeJson(FILE, this.list().filter((r) => r.projectId !== projectId)); }
}
