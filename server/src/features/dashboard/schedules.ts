import type { DashboardSchedule, ScheduleView } from '../../../../contracts/api.ts';

// Each schedule's latest runs, oldest first, and why it does not run on its own when it does not.
export function schedulesSection(views: ScheduleView[], projectId: string | null, runs: number, name: (id: string) => string): DashboardSchedule[] {
  return views.filter((s) => !projectId || s.projectId === projectId).map((s) => ({
    id: s.id, title: s.title, projectId: s.projectId, projectName: name(s.projectId),
    off: s.disabledReason ?? (s.enabled ? null : s.trust ? 'Switched off' : 'Needs a manual run before it can be switched on'),
    nextDue: s.nextDue, running: s.running !== null,
    runs: s.runs.slice(0, runs).reverse().map((r) => ({ at: r.startedAt, outcome: r.outcome, sessionId: r.sessionId })),
  }));
}
