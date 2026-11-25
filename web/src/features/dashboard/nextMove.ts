import type { DashboardActivity, DashboardFix, DashboardLayer, DashboardLayerId } from '../../../../contracts/api.ts';

export interface NextMove { title: string; why: string; fix: DashboardFix; layer: DashboardLayerId | null }

// One thing to do now, from real state only: an agent waiting on you, then the first layer with a problem, then the first not set up.
// Null when nothing needs doing; a standing next step would make finished work look unfinished.
export function nextMove(layers: DashboardLayer[], now: DashboardActivity['now']): NextMove | null {
  if (now.waiting > 0) {
    return {
      title: now.waiting === 1 ? 'An agent waits for your answer' : `${now.waiting} agents wait for your answer`,
      why: 'Their chats are paused until you approve or decline.',
      fix: { label: 'Answer in the Inbox', view: 'inbox', projectId: null },
      layer: null,
    };
  }
  const pick = layers.find((l) => l.state === 'attention' && l.fix) ?? layers.find((l) => l.state === 'empty' && l.fix);
  if (!pick?.fix) return null;
  return { title: pick.summary, why: pick.missing ?? '', fix: pick.fix, layer: pick.id };
}
