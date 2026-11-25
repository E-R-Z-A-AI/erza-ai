import type { SessionRecord } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { budgetStopText, dayStopText, daySpend, monthSpend, monthStopText, personaStopText, reachedBudget, taskChain, taskSpend } from './task-spend.ts';

// What sessions have spent, and whether the next turn may start: the task's cap, the project's month, the persona's own.
export class SessionBudget {
  private readonly config: Config;
  private readonly records: () => SessionRecord[];
  private readonly recordOf: (id: string) => SessionRecord | undefined;
  private personaCap: (personaId: string) => number | null = () => null;
  // The project's monthly cap from the effective policy; without one, the setting.
  private projectCap: (projectId: string) => number | null = () => this.config.projectBudgetUsdPerMonth || null;

  constructor(config: Config, records: () => SessionRecord[], recordOf: (id: string) => SessionRecord | undefined) {
    this.config = config;
    this.records = records;
    this.recordOf = recordOf;
  }

  setPersonaCap(cap: (personaId: string) => number | null): void { this.personaCap = cap; }
  setProjectCap(cap: (projectId: string) => number | null): void { this.projectCap = cap; }

  taskSpend(r: SessionRecord) { return taskSpend(taskChain(this.recordOf, r)); }

  personaSpend(personaId: string): { usd: number; sessions: number } {
    const records = this.records().filter((r) => r.persona?.id === personaId);
    return { usd: monthSpend(records), sessions: records.length };
  }

  // snapshot: the cap the persona had at start; the lower of it and the live cap applies.
  monthBlock(projectId: string, personaId?: string, snapshot?: number | null, extra = 0): string | null {
    const cap = this.projectCap(projectId);
    const project = cap ? monthSpend(this.records().filter((r) => r.projectId === projectId)) + extra : 0;
    if (cap && project >= cap) return monthStopText(cap, project);
    const day = this.config.projectBudgetUsdPerDay;
    if (day) {
      const today = daySpend(this.records().filter((r) => r.projectId === projectId)) + extra;
      if (today >= day) return dayStopText(day, today);
    }
    const caps = [personaId ? this.personaCap(personaId) : null, snapshot ?? null].filter((c): c is number => Boolean(c));
    const own = caps.length ? Math.min(...caps) : null;
    if (!own) return null;
    const spent = this.personaSpend(personaId!).usd + extra;
    return spent >= own ? personaStopText(own, spent) : null;
  }

  monthLeft(projectId: string): number | null {
    const cap = this.projectCap(projectId);
    return cap ? Math.max(0, cap - monthSpend(this.records().filter((r) => r.projectId === projectId))) : null;
  }

  dayLeft(projectId: string): number | null {
    const cap = this.config.projectBudgetUsdPerDay;
    return cap ? Math.max(0, cap - daySpend(this.records().filter((r) => r.projectId === projectId))) : null;
  }

  taskBlock(r: SessionRecord, cap: number | null | undefined, extra = 0): string | null {
    const chain = taskChain(this.recordOf, r);
    const spend = taskSpend(chain);
    return reachedBudget(extra ? { ...spend, costUsd: (spend.costUsd ?? 0) + extra } : spend, cap) ? budgetStopText(cap!, chain.length) : null;
  }
}
