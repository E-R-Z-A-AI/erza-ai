import { SCHEDULE_JOBS, type ScheduleCadence, type ScheduleEventTrigger, type ScheduleJob } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { triggerRefusal, type ProjectRecord } from '../projects/index.ts';
import { HttpError } from '../../shared/http.ts';
import { cadenceProblem, cleanCadence } from './cadence.ts';
import { cronGapMinutes } from './cadence-cron.ts';
import { cleanCeiling } from './ceiling.ts';
import { cleanEvent, eventProblem } from './event-trigger.ts';
import { unattendedDefault, unattendedModes, WRITING_SCHEDULE_NOTE } from './modes.ts';
import type { ScheduleEnv } from './runner.ts';
import type { ScheduleFields, StoredSchedule } from './store.ts';
import { machineZone, zoneProblem } from './zone.ts';

function text(v: unknown, name: string, max: number): string {
  if (typeof v !== 'string' || !v.trim()) throw new HttpError(`Write a ${name} first.`);
  if (v.length > max) throw new HttpError(`The ${name} is longer than ${max} characters.`);
  return v.trim();
}

// A whole schedule as it would be after this request; an update sends only what changes.
export function scheduleFields(b: Record<string, unknown>, config: Config, env: ScheduleEnv, current?: StoredSchedule): ScheduleFields {
  const pick = <T>(key: string, fallback: T | undefined): unknown => (b[key] !== undefined ? b[key] : fallback);
  const projectId = String(pick('projectId', current?.projectId) ?? '');
  const project = env.registry.get(projectId);
  if (!project) throw new HttpError('Choose a registered project.', 404);
  const job = pick('job', current?.job);
  if (job !== undefined && job !== null && !SCHEDULE_JOBS.includes(job as ScheduleJob)) throw new HttpError(`A job is one of: ${SCHEDULE_JOBS.join(', ')}.`);
  if (job) {
    const workflowId = job === 'workflow' ? pick('workflowId', current?.workflowId) : undefined;
    if (job === 'workflow' && (typeof workflowId !== 'string' || !workflowId.trim())) throw new HttpError('Choose the workflow this schedule starts (workflowId).');
    return { ...common(b, config, pick, current, projectId, project), providerId: '', mode: '', connections: [], job: job as ScheduleJob, prompt: JOB_PROMPT[job as ScheduleJob], workflowId: workflowId as string | undefined };
  }
  const providerId = String(pick('providerId', current?.providerId) ?? '');
  const descriptor = env.sessions.descriptor(providerId);
  if (!descriptor) throw new HttpError(`Choose a runtime: ${env.sessions.adapters().map((a) => a.descriptor.id).join(' or ')}.`);
  const modes = unattendedModes(descriptor, env.writes?.(descriptor.id) ?? false);
  const keptMode = current && current.providerId === providerId ? current.mode : undefined;
  const mode = pick('mode', keptMode ?? unattendedDefault(descriptor));
  if (typeof mode !== 'string' || !modes.some((m) => m.value === mode)) throw new HttpError(`A scheduled ${descriptor.name} run can use: ${modes.map((m) => m.value).join(', ') || 'no mode'}. ${WRITING_SCHEDULE_NOTE}`);
  const executor = pick('executor', current?.executor);
  if (executor !== undefined && executor !== null && executor !== 'fixed' && executor !== 'auto-model') throw new HttpError('executor is fixed or auto-model.');
  // Kept ones are not checked again: a run is offered only those still enabled for the project.
  const connections = b.connections !== undefined ? b.connections : current?.projectId === projectId ? current.connections : [];
  if (b.connections !== undefined) {
    if (!Array.isArray(connections) || !connections.every((id) => typeof id === 'string') || new Set(connections).size !== connections.length) throw new HttpError('connections must be a list of distinct connection ids.');
    const foreign = connections.filter((id) => !project.enabledMcp.includes(id));
    if (foreign.length) throw new HttpError(`A schedule can only use connections enabled for its project; not enabled: ${foreign.join(', ')}.`);
  }
  return {
    ...common(b, config, pick, current, projectId, project), providerId, mode, connections: connections as string[], job: undefined, workflowId: undefined, executor: executor === 'auto-model' ? 'auto-model' : undefined,
    prompt: text(pick('prompt', current?.prompt), 'prompt', config.promptLimitChars),
  };
}

// What a job does, said where an agent schedule keeps its prompt; the job ignores it.
export const JOB_PROMPT: Record<ScheduleJob, string> = {
  'kit-drift': "Run the kit's drift check and draft a doc change for each finding, for approval in the Inbox.",
  'weekly-report': "Write this project's weekly report from git and the kit's numbers, for you only.",
  workflow: 'Start the chosen workflow.',
  'agile-digest': 'Post what the agents did and what waits on you to the Inbox, when it changed.',
  'agile-review': "Post the last ended iteration's review report to the Inbox, once.",
  'agile-retro': "Post the last ended iteration's retro to the Inbox, once.",
};

type Picker = <T>(key: string, fallback: T | undefined) => unknown;

function common(b: Record<string, unknown>, config: Config, pick: Picker, current: StoredSchedule | undefined, projectId: string, project: ProjectRecord): Common {
  const rawEvent = pick('event', current?.event);
  const event = rawEvent === undefined || rawEvent === null ? undefined : rawEvent as ScheduleEventTrigger;
  if (event) { const bad = eventProblem(event, config.scheduleEventDebounceMaxMs); if (bad) throw new HttpError(bad); }
  const cadence = pick('cadence', current?.cadence) ?? (event ? IDLE_CADENCE : undefined);
  const timeZone = pick('timeZone', current?.timeZone ?? machineZone());
  const zone = zoneProblem(timeZone);
  if (zone) throw new HttpError(zone);
  const problem = cadenceRefusal(cadence, timeZone as string, config);
  if (problem) throw new HttpError(problem);
  const enabled = pick('enabled', current?.enabled ?? false);
  if (typeof enabled !== 'boolean') throw new HttpError('enabled must be true or false.');
  // Checked only for what is new, so a schedule a switch stopped can still be edited, turned off or deleted.
  const fresh = !current || current.projectId !== projectId || JSON.stringify(cadence) !== JSON.stringify(current.cadence) || (enabled && !current.enabled);
  const gated = fresh ? cadenceGate(cadence as ScheduleCadence, config, project) ?? (enabled && event ? eventGate(event, config, project) : null) : null;
  if (gated) throw new HttpError(gated, 409);
  return {
    projectId, enabled,
    title: text(pick('title', current?.title), 'title', config.scheduleTitleChars),
    cadence: cleanCadence(cadence as ScheduleCadence), timeZone: timeZone as string, event: event && cleanEvent(event),
    onlyChanges: onlyChanges(pick('onlyChanges', current?.onlyChanges)),
    ceiling: b.ceiling !== undefined ? cleanCeiling(b.ceiling, config) : current?.ceiling,
  };
}
function onlyChanges(v: unknown): boolean | undefined {
  if (v !== undefined && typeof v !== 'boolean') throw new HttpError('onlyChanges must be true or false.');
  return v || undefined;
}
const HOUR_MINUTES = 60;

// Why a cron or minute schedule may not run in this project now: its kill switch, or for minutes the project's opt-in.
export const cadenceGate = (c: ScheduleCadence, config: Config, project: ProjectRecord | undefined): string | null =>
  (c.kind === 'cron' || c.kind === 'minutes' ? triggerRefusal(config, c.kind, project) : null);

// A board-card-changed schedule starts runs from changes, so it needs the project's opt-in for them.
export const eventGate = (e: ScheduleEventTrigger | undefined, config: Config, project: ProjectRecord | undefined): string | null =>
  (e?.name === 'board-card-changed' ? triggerRefusal(config, 'changes', project) : null);

// Why this cadence cannot be saved in this zone, or null; the zone itself is already known to be valid.
export function cadenceRefusal(cadence: unknown, zone: string, config: Config): string | null {
  const problem = cadenceProblem(cadence, config.scheduleMaxIntervalHours, { min: config.scheduleMinIntervalMinutes, sample: config.scheduleCronSample, zone });
  if (problem) return problem;
  const c = cadence as ScheduleCadence;
  const often = c.kind === 'minutes' || (c.kind === 'cron' && cronGapMinutes(c.expr, zone, config.scheduleCronSample) < HOUR_MINUTES);
  return often && !(config.scheduleBudgetUsdPerDay > 0) ? 'A schedule that runs more often than once an hour needs a daily spend limit for scheduled runs. Set one above $0 in Settings, under General, first.' : null;
}

const IDLE_CADENCE: ScheduleCadence = { kind: 'interval', hours: 24 };

type Common = Omit<ScheduleFields, 'providerId' | 'mode' | 'connections' | 'prompt' | 'job' | 'executor'>;
