import type { RoutingProposal } from '../../../../contracts/api.ts';
import type { RouterDeps } from './decide/types.ts';
import { buildReport } from './outcomes/report.ts';
import { proposalsFrom } from './outcomes/proposals.ts';
import type { TaskLog } from './task-log.ts';
import { validationContext } from './validation-context.ts';

// Raise and lower proposals from the person's own results: shown in the report, sent once to the Inbox, applied only on the person's click.
export class RoutingProposals {
  private readonly deps: RouterDeps;
  private readonly log: TaskLog;
  private readonly note: (n: { title: string; message: string }) => void;
  private readonly sent = new Set<string>();
  private checkedAt = 0;

  constructor(deps: RouterDeps, log: TaskLog, note: (n: { title: string; message: string }) => void) { this.deps = deps; this.log = log; this.note = note; }

  current(projectId: string | null = null): RoutingProposal[] {
    const c = this.deps.config;
    const policy = this.deps.policy.effective(projectId ?? undefined);
    const report = buildReport({ rows: this.deps.history(), outcomes: this.log.readOutcomes(), config: c, policy, catalog: this.deps.catalog(), projectId, days: c.routingStatsDays });
    return proposalsFrom(report, policy, c);
  }

  check(now = Date.now()): void {
    if (now - this.checkedAt < this.deps.config.routingProposalCheckMs) return;
    this.checkedAt = now;
    for (const p of this.current()) {
      if (this.sent.has(p.id)) continue;
      this.sent.add(p.id);
      this.note({ title: p.direction === 'raise' ? 'Routing: move work up a tier?' : 'Routing: move work down a tier?', message: `${p.text} Open Models, Routing to apply it; nothing changes until you do.` });
    }
  }

  async apply(id: string): Promise<RoutingProposal> {
    const p = this.current().find((x) => x.id === id);
    if (!p) throw Object.assign(new Error('That proposal no longer holds. The figures changed.'), { status: 404 });
    const settings = this.deps.policy.file().settings;
    const patch = { ...settings, table: { ...settings.table, [p.kind]: { ...settings.table?.[p.kind], [p.size]: p.to } } };
    this.deps.policy.save('settings', null, patch, await validationContext(this.deps), false);
    return p;
  }
}
