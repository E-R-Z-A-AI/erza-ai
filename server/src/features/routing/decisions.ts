import type { AutoDecision, AutoStamp } from '../../../../contracts/api.ts';

// The last Auto decision shown in each project's composer. The next session started there takes it as a stamp, so the
// record says what Auto picked and whether the person started another agent instead.
export class AutoDecisions {
  private readonly ttlMs: number;
  private readonly held = new Map<string, { at: number; decision: AutoDecision }>();

  constructor(ttlMs: number) { this.ttlMs = ttlMs; }

  remember(projectId: string, decision: AutoDecision): void { this.held.set(projectId, { at: Date.now(), decision }); }

  take(projectId: string, chosen: string): AutoStamp | null {
    const h = this.held.get(projectId);
    this.held.delete(projectId);
    if (!h || Date.now() - h.at > this.ttlMs) return null;
    const { agentId, kind, reason } = h.decision;
    return { agentId, kind, reason, chosen, overridden: agentId !== chosen };
  }
}
