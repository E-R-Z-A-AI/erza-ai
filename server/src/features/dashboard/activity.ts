import type { DashboardActivity, DashboardRange } from '../../../../contracts/api.ts';
import { approvalsSection } from './approvals.ts';
import { rangeBuckets } from './buckets.ts';
import { agentCarriers, projectCarriers } from './carriers.ts';
import type { DashboardDeps } from './deps.ts';
import type { Digests, SessionDigest } from './digest.ts';
import { knowledgeOf, memorySection, skillsSection } from './knowing.ts';
import { nowSection } from './now.ts';
import { outcomesSection } from './outcomes.ts';
import { schedulesSection } from './schedules.ts';
import { usageSection } from './usage.ts';

export const scoped = (deps: DashboardDeps, digests: Digests, projectId: string | null): SessionDigest[] =>
  deps.sessions.records().filter((r) => !projectId || r.projectId === projectId).map((r) => digests.of(r));

export function buildActivity(deps: DashboardDeps, digests: Digests, range: DashboardRange, projectId: string | null, now = new Date()): DashboardActivity {
  const { config } = deps;
  const top = config.dashboardTop;
  const b = rangeBuckets(range, now);
  const all = scoped(deps, digests, projectId);
  const projects = deps.projects();
  const known = new Map(projects.map((p) => [p.id, p]));
  const name = (id: string, fallback = 'A removed project') => known.get(id)?.name ?? fallback;
  const first = all.reduce((min, d) => Math.min(min, d.createdAt), Infinity);
  const from = Number.isFinite(first) ? new Date(first).toISOString() : null;
  const inScope = projects.filter((p) => !projectId || p.id === projectId);
  return {
    generatedAt: now.toISOString(), range, unit: b.unit, projectId,
    buckets: b.starts.map((t) => new Date(t).toISOString()), end: new Date(b.end).toISOString(),
    now: nowSection(all),
    usage: { from, ...usageSection(all, b, config.dashboardSeries) },
    sessions: { from, ...outcomesSection(all, b, new Set(projects.filter((p) => p.kind === 'software').map((p) => p.id))) },
    approvals: { from, ...approvalsSection(all, b, top) },
    schedules: schedulesSection(deps.schedules(), projectId, config.dashboardScheduleRuns, (id) => name(id)),
    projects: projectId ? [] : projectCarriers(all, b, top, name),
    agents: agentCarriers(all, b, top),
    knowledge: inScope.slice(0, config.pageSize).map((p) => knowledgeOf(p, deps.knowledge(p.id))),
    memory: memorySection(deps.memory.list(), deps.memory.proposals(), b, projectId),
    skills: skillsSection(all, b, new Set(inScope.flatMap((p) => p.enabledSkills)).size, top),
  };
}
