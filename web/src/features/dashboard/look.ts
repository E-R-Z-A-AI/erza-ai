import { AlertTriangle, CheckCircle2, MinusCircle } from 'lucide-react';
import type { ApprovalDecider, DashboardLayerId, DashboardLayerState, ScheduleOutcome, SessionEnding } from '../../../../contracts/api.ts';
import type { StateLook } from '../../shared/status.ts';
import type { Swatch } from '../../shared/charts/types.ts';

export const LAYER_TITLE: Record<DashboardLayerId, string> = {
  identity: 'Identity', context: 'Context', skills: 'Skills', memory: 'Memory', connections: 'Connections', verification: 'Verification', automations: 'Schedules',
};

export const LAYER_STATE: Record<DashboardLayerState, StateLook> = {
  ready: { label: 'Ready', tone: 'ok', icon: CheckCircle2 },
  attention: { label: 'Needs attention', tone: 'warn', icon: AlertTriangle },
  empty: { label: 'Not set up', tone: 'neutral', icon: MinusCircle },
};

const s = (tone: string, mark: Swatch['mark'] = 'solid'): Swatch => ({ tone, mark });

// A session that completed is an agent that finished, not work accepted, so it is silver and never the verified green.
export const ENDING: Record<SessionEnding, { label: string; swatch: Swatch }> = {
  completed: { label: 'Completed', swatch: s('text-chart-1') },
  failed: { label: 'Failed', swatch: s('text-bad') },
  limited: { label: 'Stopped at a limit', swatch: s('text-warn', 'hatch') },
  cancelled: { label: 'Cancelled', swatch: s('text-chart-3') },
  interrupted: { label: 'Interrupted', swatch: s('text-warn', 'dots') },
};

export const DECIDER: Record<ApprovalDecider, { label: string; swatch: Swatch }> = {
  person: { label: 'You', swatch: s('text-chart-1') },
  policy: { label: 'Project policy', swatch: s('text-chart-2') },
  rule: { label: 'A command rule', swatch: s('text-chart-3') },
  timeout: { label: 'No answer in time', swatch: s('text-warn', 'hatch') },
  unattended: { label: 'Refused, nobody there', swatch: s('text-bad', 'hatch') },
  floor: { label: 'Never allowed', swatch: s('text-bad') },
};

export const TOKEN_KINDS = {
  fresh: { label: 'New input', swatch: s('text-chart-1') },
  output: { label: 'Output', swatch: s('text-chart-2') },
} as const;

// Runtime and model series, in rank order; marks repeat only after the luminance steps run out.
export const AGENT_SWATCHES: Swatch[] = [s('text-chart-1'), s('text-chart-2'), s('text-chart-3'), s('text-chart-2', 'hatch'), s('text-chart-3', 'dots'), s('text-chart-1', 'hatch')];

export const RUN: Record<ScheduleOutcome, { label: string; swatch: Swatch }> = {
  passed: { label: 'Passed', swatch: s('text-chart-1') },
  failed: { label: 'Failed', swatch: s('text-bad') },
  limited: { label: 'Stopped at its limit', swatch: s('text-warn', 'hatch') },
  missed: { label: 'Missed', swatch: s('text-chart-3', 'dots') },
  'nothing-new': { label: 'Nothing new', swatch: s('text-chart-1', 'hatch') },
  'skipped-busy': { label: 'Skipped, busy', swatch: s('text-chart-3', 'hatch') },
  'skipped-off': { label: 'Skipped, switched off', swatch: s('text-chart-3', 'hatch') },
  cancelled: { label: 'Cancelled', swatch: s('text-chart-3') },
};
