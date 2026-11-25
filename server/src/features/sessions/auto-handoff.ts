import fs from 'node:fs';
import type { SessionRecord } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { ProjectRegistry } from '../projects/index.ts';
import { HANDOFF_CONTINUE } from './handoff.ts';
import { startHandoff, type HandoffDeps } from './handoff-start.ts';

const chainLength = (sessions: HandoffDeps['sessions'], r: SessionRecord, cap: number): number => {
  let n = 0;
  for (let s: SessionRecord | undefined = r; s?.handoffFrom && n <= cap; s = sessions.get(s.handoffFrom)) n++;
  return n;
};

// Only an unattended run that stopped at its ceiling with a full context; a finished one is done, a usage limit needs the person.
export function autoHandoff(deps: HandoffDeps & { registry: ProjectRegistry; audit: Audit }): (r: SessionRecord, unattended: boolean) => void {
  const { config, sessions, registry, audit } = deps;
  return (r, unattended) => {
    if (!config.handoffAuto || !unattended || !r.contextFull || r.handoffTo || r.status !== 'limited' || r.breaker) return;
    const note = (action: string, detail: string, outcome: string, sessionId = r.id) => audit({ actor: 'app', area: 'sessions', action, projectId: r.projectId, sessionId, detail, outcome });
    const project = registry.get(r.projectId);
    if (!project || !fs.existsSync(project.path)) return note('automatic handoff skipped', 'The project is gone.', 'skipped');
    if (chainLength(sessions, r, config.handoffAutoMax) >= config.handoffAutoMax) return note('automatic handoff skipped', `Already continued ${config.handoffAutoMax} times; the person decides next.`, 'skipped');
    const ceiling = sessions.ceilingOf(r.id);
    const mcp = r.capabilities?.mcp.map((m) => m.id);
    startHandoff(deps, r, project, {
      runtime: r.profileId ?? r.provider, mode: r.mode, prompt: HANDOFF_CONTINUE, choice: { unattended: true, ...(mcp ? { mcp } : {}) }, more: { unattended: true, actor: 'app', ...(r.scheduleId ? { scheduleId: r.scheduleId } : {}), ...(r.origin ? { origin: r.origin } : {}), ...(ceiling ? { ceiling } : {}), heldLabels: sessions.dataGuard(r.id)?.sources() ?? [] },
    }).then(
      (next) => note('automatic handoff', `Context ${Math.round(r.contextFull! * 100)}% full; continued in a fresh session from the checkpoint.`, 'started', next.id),
      (error) => note('automatic handoff failed', error instanceof Error ? error.message : String(error), 'failed'),
    );
  };
}
