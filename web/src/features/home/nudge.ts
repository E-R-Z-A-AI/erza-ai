import type { InboxItem } from '../../../../contracts/api.ts';
import { stepName } from '../../../../contracts/workflow-step-names.ts';

export interface Waiting { id: string; title: string; detail: string; dueAt: number | null; item: InboxItem }
export interface NudgeState { seen: Set<string>; reminded: Set<string> }
export interface Nudges { opened: Waiting[]; remind: Waiting[] }

export const newNudgeState = (): NudgeState => ({ seen: new Set(), reminded: new Set() });

// Session and workflow approvals alike; an item without a deadline still counts as waiting.
export const waitingOf = (items: InboxItem[]): Waiting[] =>
  items.filter((i) => i.kind === 'approval' && (i.approval || i.dueAt !== undefined || i.id.startsWith('approval:'))).map((i) => ({ id: i.id, title: i.approval ? [i.approval.workflowName, i.approval.stepType && stepName(i.approval.stepType)].filter(Boolean).join(': ') : i.title, detail: i.approval?.question ?? i.detail, dueAt: i.approval?.dueAt ?? i.dueAt ?? null, item: i }));

// What to tell the person now: approvals not yet announced, and those nearing their deadline that were not yet reminded.
export function nudges(waiting: Waiting[], state: NudgeState, now: number, remindBeforeMs: number): Nudges {
  const ids = new Set(waiting.map((w) => w.id));
  for (const set of [state.seen, state.reminded]) for (const id of set) if (!ids.has(id)) set.delete(id);
  const near = (w: Waiting) => w.dueAt !== null && w.dueAt > now && w.dueAt - now <= remindBeforeMs;
  const opened = waiting.filter((w) => !state.seen.has(w.id));
  for (const w of opened) { state.seen.add(w.id); if (near(w)) state.reminded.add(w.id); }
  const remind = waiting.filter((w) => !opened.includes(w) && !state.reminded.has(w.id) && near(w));
  for (const w of remind) state.reminded.add(w.id);
  return { opened, remind };
}

export function timeLeft(ms: number): string {
  const min = Math.ceil(ms / 60_000);
  return min > 1 ? `about ${min} minutes` : 'under a minute';
}

// One toast for every approval waiting: a reminder before it closes outranks the tally.
export function approvalToast(waiting: Waiting[], remind: Waiting[], now: number): { title: string; detail: string; one: Waiting | null } | null {
  const soon = remind[0];
  if (soon) return { title: 'Approval closing soon', detail: `${soon.title}: denied in ${timeLeft(soon.dueAt! - now)} unless you answer.`, one: waiting.length === 1 ? soon : null };
  if (waiting.length === 0) return null;
  if (waiting.length === 1) return { title: 'Waiting for your approval', detail: waiting[0].title, one: waiting[0] };
  return { title: `${waiting.length} need you`, detail: waiting.map((w) => w.title).join(', '), one: null };
}
