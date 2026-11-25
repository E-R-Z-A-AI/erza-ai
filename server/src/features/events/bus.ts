import type { Ritual } from '../../../../contracts/rituals.ts';
import type { AppEventName, BoardActor, CardStatus, ProjectKind, SessionStatus } from '../../../../contracts/api.ts';

export type AppEvent =
  | { name: 'git-head-moved'; projectId: string; from: string | null; to: string }
  | { name: 'index-synced'; projectId: string }
  | { name: 'inbox-changed'; projectId?: string; scheduleId?: string }
  | { name: 'session-settled'; projectId: string; sessionId: string; status: SessionStatus; unattended: boolean; scheduleId?: string }
  // A turn has passed its gates and the runtime is starting; every turn of a session sends one.
  | { name: 'session-started'; projectId: string; sessionId: string }
  // Lifecycle of a registration; not schedule triggers, since a schedule belongs to its project and cannot hear either.
  | { name: 'project-added'; projectId: string; kind: ProjectKind }
  | { name: 'project-removed'; projectId: string }
  // A stored policy changed; cached effective policies are dropped.
  | { name: 'policy-changed'; level: string; levelId: string }
  // A workflow's current version moved (publish or rollback); the trigger table follows it (spec 12).
  // A persona or connection was placed in other projects, or its overlay changed.
  | { name: 'placement-changed'; kind: 'persona' | 'connection'; id: string }
  | { name: 'workflow-published'; workflowId: string; versionId: string }
  | { name: 'background-spend-changed' }
  | { name: 'memory-changed' }
  // entered: the card was created or moved to another column by this change.
  | { name: 'board-card-changed'; projectId: string; cardId: string; status: CardStatus | 'removed'; by: BoardActor['kind']; entered: boolean }
  | { name: 'iteration-started' | 'iteration-ended' | 'iteration-closed'; projectId: string; iterationId: string }
  | { name: 'agile-ritual-posted'; projectId: string; ritual: Ritual }
  | { name: 'browser-session-changed'; projectId: string; sessionId: string }
  | { name: 'workflow-run-finished'; runId: string; workflowId: string; outcome: 'finished' | 'failed' | 'cancelled' };

export type { AppEventName };

export class EventBus {
  private readonly listeners = new Set<(event: AppEvent) => void>();

  on(listener: (event: AppEvent) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  emit(event: AppEvent): void {
    for (const listener of this.listeners) { try { listener(event); } catch { /* one subscriber must not stop the rest */ } }
  }
}

export function describeEvent(e: AppEvent): string {
  switch (e.name) {
    case 'git-head-moved': return `git-head-moved ${e.from ?? 'none'} to ${e.to}`;
    case 'session-settled': return `session-settled ${e.sessionId} (${e.status})`;
    default: return e.name;
  }
}
