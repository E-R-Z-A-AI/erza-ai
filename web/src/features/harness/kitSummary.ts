import { BookOpen, GitCommitHorizontal } from 'lucide-react';
import type { HarnessWorkspace, KitState, OverviewResponse, ReportTask, Status } from '../../../../contracts/api.ts';
import { plural, when } from '../../shared/format.ts';
import { lookOf, READING, STATUS, type StateLook } from '../../shared/status.ts';

const has = (state: KitState, path: string) => state.files.some((f) => f.path === path);

// Kit 2.0 stamps .claude/harness-kit.version and wires one completion gate for both runtimes (Codex runs
// .claude/hooks/run); an earlier kit wired a writes guard per runtime, with a copy under .codex/hooks/.
export const isKit2 = (state: KitState): boolean => has(state, '.claude/harness-kit.version') && has(state, '.claude/hooks/completion-gate.ps1');

// Each line stands only on files actually present in this project.
export function kitDoes(state: KitState): string[] {
  const kit2 = isKit2(state);
  const claude = has(state, '.claude/settings.json') && (kit2 || has(state, '.claude/hooks/guard-task-writes.ps1'));
  const codex = has(state, '.codex/hooks.json') && (kit2 || has(state, '.codex/hooks/guard-task-writes.ps1'));
  const guarded = [claude && 'Claude Code', codex && 'Codex'].filter(Boolean).join(' and ');
  const task = `the task ${claude && codex ? 'they are' : 'it is'} on`;
  return [
    has(state, 'AGENTS.md') && 'Gives every agent working here the same rules to read first.',
    guarded && (kit2
      ? `Stops ${guarded} once before ending a chat that changed code with no recorded check, or changed files outside ${task}.`
      : `Stops ${guarded} from changing files outside ${task}.`),
    has(state, '.agents/tasks/README.md') && 'Writes each piece of work down as a task: what it may change and how it is checked.',
    has(state, '.agents/handoff/README.md') && 'Leaves notes on open work, so the next chat picks up where the last one stopped.',
    !!state.scopes && "Runs the project's build and test checks and keeps the results as proof.",
  ].filter((line): line is string => !!line);
}

export interface Guard { name: string; look: StateLook; line: string }

const HOOK: Partial<Record<Status, StateLook>> = {
  observed: { ...STATUS.observed, label: 'Working' },
  configured: { ...STATUS.configured, label: 'Set up' },
  'not-configured': { ...STATUS.warning, label: 'Off' },
  unknown: { ...STATUS.unknown, label: 'Not checked yet' },
};

// reading: the report is being read right now, so what it alone can tell says Reading… rather than not checked.
const lookUnlessReading = (map: Partial<Record<Status, StateLook>>, key: Status, reading: boolean): StateLook => (reading && key === 'unknown' ? READING : lookOf(map, key));
const ASK_REPORT = (reading: boolean) => (reading ? "Reading the kit's report…" : 'Read the kit report to find out.');

export function guards(o: OverviewResponse, state: KitState, reading = false): Guard[] {
  const { statuses, harness, hooksObserved } = o;
  const off = (wired: boolean, runtime: string) => (wired ? `Some of the kit's guards are not wired for ${runtime}.` : `${runtime} works here without the kit's guards.`);
  const rows: Guard[] = [
    {
      name: 'Claude Code', look: lookUnlessReading(HOOK, statuses.claudeHooks, reading),
      line: statuses.claudeHooks === 'observed' ? `Seen guarding a chat ${when(hooksObserved?.at)}.`
        : statuses.claudeHooks === 'configured' ? 'Set up; not yet seen in a chat started from ERZA.'
          : statuses.claudeHooks === 'not-configured' ? off(harness.claudeWiring, 'Claude Code') : ASK_REPORT(reading),
    },
    {
      name: 'Codex', look: lookUnlessReading(HOOK, statuses.codexHooks, reading),
      line: statuses.codexHooks === 'configured' ? 'Set up; Codex runs them only after you trust them in Codex under /hooks.'
        : statuses.codexHooks === 'not-configured' ? off(harness.codexWiring, 'Codex') : ASK_REPORT(reading),
    },
    has(state, 'AGENTS.md')
      ? { name: 'Other agents', look: { label: 'Rules only', tone: 'neutral', icon: BookOpen, hint: 'Nothing enforces AGENTS.md' }, line: 'Any agent that reads AGENTS.md gets the rules; nothing stops it from breaking them.' }
      : { name: 'Other agents', look: { ...STATUS.warning, label: 'Off' }, line: 'There is no AGENTS.md, so other agents get no rules.' },
  ];
  if (state.commitCheck) rows.push({ name: 'Commits', look: { ...STATUS.configured, label: 'On', icon: GitCommitHorizontal }, line: "A git hook runs the kit's check before each commit." });
  return rows;
}

export const isGuardOff = (o: OverviewResponse): boolean => o.statuses.claudeHooks === 'not-configured' || o.statuses.codexHooks === 'not-configured';

// The kit's own active states plus blocked: a blocked task still holds its files while it waits for more scope.
const HOLDS = new Set(['claimed', 'active', 'review', 'blocked']);
export const holdingTasks = (tasks: ReportTask[]): ReportTask[] => tasks.filter((t) => HOLDS.has(t.state));

const CHECK: Partial<Record<Status, StateLook>> = {
  verified: { ...STATUS.verified, label: 'Passed' },
  failed: STATUS.failed,
  stale: { ...STATUS.stale, label: 'Out of date' },
  'not-tested': { ...STATUS['not-tested'], label: 'Never run' },
  unknown: { ...STATUS.unknown, label: 'Not checked yet' },
};
const HEALTH: Partial<Record<Status, StateLook>> = {
  verified: { ...STATUS.verified, label: 'Healthy' },
  warning: { ...STATUS.warning, label: 'Small issues' },
  failed: { ...STATUS.failed, label: 'Problems found' },
  unknown: { ...STATUS.unknown, label: 'Not checked yet' },
};

export function checks(o: OverviewResponse, reading = false): Guard[] {
  const run = o.report?.verification;
  const doctor = o.report?.doctor;
  return [
    {
      name: 'Last check', look: lookUnlessReading(CHECK, o.statuses.verification, reading),
      line: run ? `Build and tests ran ${when(run.started)}${run.evidence === 'stale' ? '; the code has changed since' : ''}.` : o.report ? 'No check has run on this machine yet.' : ASK_REPORT(reading),
    },
    {
      name: 'Kit health', look: lookUnlessReading(HEALTH, o.statuses.doctor, reading),
      line: doctor ? (doctor.passed && !doctor.warnings.length ? 'Every part of the kit checks out.' : `${plural(doctor.errors.length, 'problem')} and ${plural(doctor.warnings.length, 'smaller issue')}, listed below.`) : ASK_REPORT(reading),
    },
  ];
}

export interface Happening { key: string; kind: 'Decision' | 'Handoff' | 'Task done' | 'Kit change'; date: string; text: string }

export function lately(o: OverviewResponse, ws: HarnessWorkspace | null, state: KitState, limit: number): Happening[] {
  const items: Happening[] = [
    ...(ws?.decisions ?? []).filter((d) => d.modified).map((d): Happening => ({ key: d.path, kind: 'Decision', date: d.modified!, text: d.title })),
    ...(o.report?.handoff ?? []).map((h): Happening => ({ key: `h:${h.id}`, kind: 'Handoff', date: h.updated, text: h.next ? `${h.id}: ${h.next}` : h.id })),
    ...(o.report?.tasks ?? []).filter((t) => t.state === 'done' && t.evidence.when).map((t): Happening => ({ key: `t:${t.id}`, kind: 'Task done', date: t.evidence.when!, text: t.title ? `${t.id} ${t.title}` : t.id })),
    ...state.history.map((c): Happening => ({ key: `c:${c.hash}`, kind: 'Kit change', date: c.date, text: c.subject })),
  ];
  return items.sort((a, b) => Date.parse(b.date) - Date.parse(a.date)).slice(0, limit);
}
