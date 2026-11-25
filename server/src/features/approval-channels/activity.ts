import type { AppEvent } from '../events/index.ts';
import type { Activity } from './notices.ts';

export interface ActivityLook {
  session: (id: string) => { title: string; projectName: string } | null;
  projectName: (id: string) => string | null;
  workflow: (id: string) => Promise<{ name: string; projectId: string | null } | null>;
  cardTitle: (projectId: string, cardId: string) => Promise<string | null>;
}

const SETTLED: Record<string, Activity['what']> = { completed: 'finished', failed: 'failed', limited: 'failed', interrupted: 'failed', cancelled: 'cancelled' };

// The news worth a line in the chat; a session is told once when it first starts, not on every turn.
export class ActivityReader {
  private readonly look: ActivityLook;
  private readonly started = new Set<string>();
  private readonly cap: number;
  constructor(look: ActivityLook, cap = 500) { this.look = look; this.cap = cap; }

  async of(e: AppEvent): Promise<Activity | null> {
    if (e.name === 'session-started' || e.name === 'session-settled') {
      const what = e.name === 'session-started' ? (this.started.has(e.sessionId) ? null : 'started') : SETTLED[e.status] ?? null;
      if (e.name === 'session-started') { this.started.add(e.sessionId); if (this.started.size > this.cap) this.started.delete(this.started.values().next().value!); }
      const s = what ? this.look.session(e.sessionId) : null;
      return s && what ? { kind: 'session', what, title: s.title, projectId: e.projectId, project: s.projectName } : null;
    }
    if (e.name === 'board-card-changed') {
      if (e.status === 'removed') return null;
      const title = await this.look.cardTitle(e.projectId, e.cardId).catch(() => null);
      return title ? { kind: 'board', what: 'moved', title, status: e.status, projectId: e.projectId, project: this.look.projectName(e.projectId) } : null;
    }
    if (e.name === 'workflow-run-finished') {
      const w = await this.look.workflow(e.workflowId).catch(() => null);
      return w ? { kind: 'workflow', what: e.outcome, title: w.name, projectId: w.projectId, project: w.projectId ? this.look.projectName(w.projectId) : null } : null;
    }
    return null;
  }
}
