import { BookOpen, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { RunKind, RunsState } from '../../../../contracts/api.ts';
import type { StateLook } from '../../shared/status.ts';

export const RUNS_STATE: Record<RunsState, StateLook> = {
  reviewed: { label: 'Reviewed', tone: 'ok', icon: ShieldCheck, hint: 'You trusted this folder, or it only holds files ERZA knows' },
  'not-reviewed': { label: 'Choose first', tone: 'warn', icon: ShieldAlert, hint: 'Trust this folder or use study mode before the first chat' },
  study: { label: 'Study mode', tone: 'live', icon: BookOpen, hint: 'Agents only read: none of its tools run and no file changes' },
};

export const RUN_GROUPS: { kind: RunKind; title: string }[] = [
  { kind: 'hook', title: 'Hooks: commands the agent starts on an event' },
  { kind: 'setting', title: 'Settings the folder applies: tools allowed without asking, environment, helper commands' },
  { kind: 'mcp', title: 'MCP servers: programs or addresses started for a chat' },
  { kind: 'skill', title: 'Skills that carry scripts' },
  { kind: 'unreadable', title: 'Files that could not be read' },
  { kind: 'instructions', title: 'Instructions the agent will read' },
];
