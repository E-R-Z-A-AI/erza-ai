import type { AuditRow, ScheduleRun, TrialGap } from '../../../../contracts/api.ts';
import type { KeptPoint } from './deps.ts';
import type { SessionFact } from './facts.ts';
import type { Reading } from './figures.ts';

// Everything one period holds for one scope: sessions that ended in it, audit rows, kept restore points, schedule runs.
export interface Slice { sessions: SessionFact[]; audit: AuditRow[]; points: KeptPoint[]; runs: ScheduleRun[]; software: Set<string> }

export interface SectionSpec { id: string; title: string; question: string; read: (s: Slice) => Reading[]; gaps: (now: Slice) => TrialGap[] }

export const rows = (s: Slice, ...actions: string[]): AuditRow[] => s.audit.filter((r) => actions.includes(r.action));
export const sum = (values: number[]): number => values.reduce((n, v) => n + v, 0);
