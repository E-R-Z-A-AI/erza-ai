import type { ReadyPlan } from '../../../../contracts/board.ts';

// A loop that finds nothing to start would end as if every card had run: leave one note saying what held the cards back.
export function readyReport(note: (n: { title: string; message: string; projectId: string }) => void): (projectId: string, plan: Pick<ReadyPlan, 'start' | 'skipped'>) => void {
  const last = new Map<string, string>();
  return (projectId, plan) => {
    const message = plan.start.length ? '' : plan.skipped.map((s) => s.reason).join('; ');
    if (last.get(projectId) === message) return;
    last.set(projectId, message);
    if (message) note({ title: 'Ready cards are held back', message, projectId });
  };
}
