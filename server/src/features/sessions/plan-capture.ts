import fs from 'node:fs';
import path from 'node:path';
import type { SessionEvent, SessionEventBody } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import type { Live } from './live.ts';

export const PLAN_TOOL = 'ExitPlanMode';

type PlanEvent = Extract<SessionEvent, { kind: 'approval' }>;

export const planFileOf = (config: Pick<Config, 'sessionPlanDir'>, root: string, projectId: string, file: string): string =>
  path.join(path.isAbsolute(config.sessionPlanDir) ? config.sessionPlanDir : path.join(root, config.sessionPlanDir), projectId, file);

export const plansOf = (events: SessionEvent[]): PlanEvent[] => {
  const last = new Map<string, PlanEvent>();
  for (const e of events) if (e.kind === 'approval' && e.plan && e.planFile) last.set(e.approvalId, e);
  return [...last.values()];
};

// A plan is kept outside the project by default: plan mode changes nothing there. Failing to write never blocks the request.
export function keepPlan(config: Pick<Config, 'sessionPlanDir' | 'sessionPlanChars'>, live: Live, plan: string, emit: (live: Live, body: SessionEventBody) => void): { text: string; file: string | null } {
  const text = plan.slice(0, config.sessionPlanChars);
  const r = live.record;
  const file = `${r.id}-plan-${plansOf(r.events).length + 1}.md`;
  try {
    const target = planFileOf(config, r.root, r.projectId, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, `# ${r.title}\n\n${text}\n`);
  } catch (e) {
    emit(live, { kind: 'status', status: r.status, message: `The plan could not be kept as a file: ${(e as Error).message}` });
    return { text, file: null };
  }
  return { text, file };
}
