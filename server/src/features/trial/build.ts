import { TRIAL_MARKS, type ScheduleRun, type TrialExport, type TrialMarkRow, type TrialPeriod, type TrialResponse, type TrialSection, type TrialSessionMark, type TrialSessionReading } from '../../../../contracts/api.ts';
import type { TrialDeps } from './deps.ts';
import type { SessionFact } from './facts.ts';
import { pair, share, type Reading } from './figures.ts';
import type { TrialMarks } from './marks.ts';
import { windows, within, type Window } from './period.ts';
import { readAll } from './reading/assess.ts';
import { READING_GAPS, READING_SECTION, readingMeasures, readingsOf, teachFirst } from './reading/view.ts';
import type { RecordCache } from './records.ts';
import { approvalsSection, restoreSection, verificationSection } from './sections/care.ts';
import { autoSection, memorySection, searchSection, skillsSection } from './sections/learning.ts';
import { limitsSection, sessionsSection, toolsSection } from './sections/work.ts';
import type { SectionSpec, Slice } from './slice.ts';

const SPECS: SectionSpec[] = [sessionsSection, toolsSection, approvalsSection, restoreSection, searchSection, skillsSection, memorySection, verificationSection, limitsSection, autoSection];

export interface TrialState { marks: TrialMarks; cache: RecordCache }
interface Held { facts: SessionFact[]; readings: Map<string, TrialSessionReading | null>; runs: (ScheduleRun & { projectId: string })[]; software: Set<string>; marks: Record<string, TrialSessionMark> }
type Scoped = Slice & Pick<Held, 'marks' | 'readings'>;

// shortcut: still lists every session record per request, though a record's facts are only read again when it changes.
function hold(deps: TrialDeps, state: TrialState): Held {
  const all = state.cache.facts(deps.sessions(), deps.config);
  const software = new Set(deps.projects().filter((p) => p.kind === 'software').map((p) => p.id));
  return {
    facts: all.map((s) => s.fact),
    readings: readAll({ all, audit: deps.audit(), points: deps.restorePoints(), software, config: deps.config }),
    runs: deps.schedules().flatMap((s) => s.runs.map((r) => ({ ...r, projectId: s.projectId }))),
    software,
    marks: state.marks.all(),
  };
}

function slice(deps: TrialDeps, h: Held, w: Window, projectId: string | null): Scoped {
  const mine = (id: string | undefined) => !projectId || id === projectId;
  return {
    sessions: h.facts.filter((f) => mine(f.projectId) && within(w, f.endedAt)),
    audit: deps.audit().filter((r) => mine(r.projectId) && within(w, Date.parse(r.at))),
    points: deps.restorePoints().filter((p) => mine(p.projectId) && within(w, Date.parse(p.at))),
    runs: h.runs.filter((r) => mine(r.projectId) && within(w, Date.parse(r.startedAt))),
    software: h.software,
    marks: h.marks,
    readings: h.readings,
  };
}

function usefulness(s: Scoped): Reading[] {
  const marked = s.sessions.map((f) => s.marks[f.id]).filter(Boolean);
  return [
    share('marked', 'Finished chats you marked', marked.length, s.sessions.length),
    ...TRIAL_MARKS.map((m) => share(m, m === 'useful' ? 'Useful' : m === 'partly' ? 'Partly useful' : 'Wasted', marked.filter((x) => x.mark === m).length, marked.length, 'Of the chats you marked.')),
  ];
}

const USEFULNESS = { id: 'usefulness', title: 'Was it useful?', question: 'Your own verdict on finished chats; logs cannot tell this.' };
const readingRows = (s: Scoped) => readingMeasures(s.sessions.map((f) => s.readings.get(f.id) ?? null));

function sections(deps: TrialDeps, h: Held, period: TrialPeriod, projectId: string | null): TrialSection[] {
  const w = windows(period);
  const now = slice(deps, h, w.now, projectId);
  const before = slice(deps, h, w.before, projectId);
  const min = deps.config.trialMinCount;
  return [
    { ...USEFULNESS, measures: pair(usefulness(now), usefulness(before), min), gaps: [] },
    { ...READING_SECTION, measures: pair(readingRows(now), readingRows(before), min), gaps: READING_GAPS },
    ...SPECS.map((spec) => ({ id: spec.id, title: spec.title, question: spec.question, measures: pair(spec.read(now), spec.read(before), min), gaps: spec.gaps(now) })),
  ];
}

const earliest = (times: string[]): string | null => times.reduce<string | null>((min, t) => (min === null || t < min ? t : min), null);

function rowsOf(deps: TrialDeps, h: Held, w: Window, projectId: string | null): TrialMarkRow[] {
  return slice(deps, h, w, projectId).sessions.sort((a, z) => z.endedAt - a.endedAt).map((f) => ({
    sessionId: f.id, projectId: f.projectId, projectName: f.projectName, title: f.title, status: f.status, endedAt: new Date(f.endedAt).toISOString(),
    mark: h.marks[f.id] ?? null, reading: h.readings.get(f.id) ?? null,
  }));
}

export function buildTrial(deps: TrialDeps, state: TrialState, period: TrialPeriod, projectId: string | null): TrialResponse {
  const { config } = deps;
  const h = hold(deps, state);
  const w = windows(period);
  const finished = rowsOf(deps, h, w.now, projectId);
  const counts = Object.fromEntries(TRIAL_MARKS.map((m) => [m, finished.filter((r) => r.mark?.mark === m).length])) as TrialResponse['marks']['counts'];
  return {
    generatedAt: new Date().toISOString(), period, projectId, from: new Date(w.now.from).toISOString(), to: new Date(w.now.to).toISOString(),
    minCount: config.trialMinCount, noteChars: config.trialNoteChars,
    reach: { audit: deps.audit()[0]?.at ?? null, sessions: earliest(deps.sessions().map((r) => r.createdAt)), restore: earliest(deps.restorePoints().map((p) => p.at)) },
    sections: sections(deps, h, period, projectId),
    marks: {
      counts, finished: finished.length,
      waiting: finished.filter((r) => !r.mark).sort(teachFirst).slice(0, config.trialWaitingShown),
      notes: finished.filter((r) => r.mark?.note).sort((a, z) => z.mark!.at.localeCompare(a.mark!.at)).slice(0, config.trialNotesShown),
    },
    readings: readingsOf(finished, config),
  };
}

export function exportTrial(deps: TrialDeps, state: TrialState, period: TrialPeriod): TrialExport {
  const h = hold(deps, state);
  const w = windows(period);
  const scopes = [{ id: null as string | null, name: 'All projects' }, ...deps.projects().map((p) => ({ id: p.id as string | null, name: p.name }))];
  return {
    generatedAt: new Date().toISOString(), period, from: new Date(w.now.from).toISOString(), to: new Date(w.now.to).toISOString(), minCount: deps.config.trialMinCount,
    scopes: scopes.map((s) => ({ projectId: s.id, projectName: s.name, sections: sections(deps, h, period, s.id) })),
    readings: rowsOf(deps, h, w.now, null),
  };
}
