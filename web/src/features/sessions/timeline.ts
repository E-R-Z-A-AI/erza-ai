import { skillOpenedAt, type SessionEvent } from '../../../../contracts/api.ts';

export type TimelineEntry =
  | { type: 'tool'; key: string; name: string; summary: string; output?: string; isError?: boolean; done: boolean; allowedBy?: string }
  | { type: 'approval'; key: string; event: Extract<SessionEvent, { kind: 'approval' }> }
  | { type: 'logs'; key: string; lines: string[] }
  | { type: 'event'; key: string; event: SessionEvent };

// A tool call merges with its result, an approval with its latest state; plain running status changes are dropped.
export function toTimeline(events: SessionEvent[]): TimelineEntry[] {
  const items: TimelineEntry[] = [];
  const tools = new Map<string, Extract<TimelineEntry, { type: 'tool' }>>();
  const approvals = new Map<string, Extract<TimelineEntry, { type: 'approval' }>>();
  for (const e of events) {
    if (e.kind === 'tool') {
      // Keyed by turn too: a runtime may number its items afresh on each resumed turn.
      const id = e.toolId ? `${e.turn}:${e.toolId}` : '';
      const existing = id ? tools.get(id) : undefined;
      if (existing) {
        if (e.phase === 'result') Object.assign(existing, { output: e.output, isError: e.isError, done: true, summary: existing.summary || e.summary, name: existing.name || e.name });
        continue;
      }
      const item = { type: 'tool' as const, key: `t${e.seq}`, name: e.name, summary: e.summary, output: e.output, isError: e.isError, done: e.phase === 'result' };
      if (id) tools.set(id, item);
      items.push(item);
    } else if (e.kind === 'approval') {
      const existing = approvals.get(e.approvalId);
      if (existing) existing.event = e;
      else { const item = { type: 'approval' as const, key: `a${e.seq}`, event: e }; approvals.set(e.approvalId, item); items.push(item); }
    } else if (e.kind === 'log') {
      const last = items.at(-1);
      if (last?.type === 'logs') last.lines.push(e.text);
      else items.push({ type: 'logs', key: `l${e.seq}`, lines: [e.text] });
    } else if ((e.kind === 'status' && (e.status === 'running' || e.status === 'awaiting-approval') && !e.message) || e.kind === 'context' || e.kind === 'cost') {
      continue;
    } else {
      items.push({ type: 'event', key: `e${e.seq}`, event: e });
    }
  }
  return items;
}

// Appends only events newer than the last one held: a reconnect or a repeated chunk never duplicates an entry.
export function appendEvents(held: SessionEvent[], incoming: SessionEvent[]): SessionEvent[] {
  const last = held.at(-1)?.seq ?? 0;
  const fresh = incoming.filter((e) => e.seq > last);
  return fresh.length ? held.concat(fresh) : held;
}

// A hook refuses either by exit code 2 or, with exit code 0, by a structured answer (deny, or block on Stop).
export function hookBlocked(e: { exitCode: number | null; output: string }): boolean {
  return e.exitCode === 2 || /"permissionDecision"\s*:\s*"deny"|"decision"\s*:\s*"block"/.test(e.output ?? '');
}

export function hookReason(output: string): string {
  try {
    const parsed = JSON.parse(output) as { hookSpecificOutput?: { permissionDecisionReason?: string }; reason?: string };
    return parsed.hookSpecificOutput?.permissionDecisionReason ?? parsed.reason ?? output;
  } catch { return output; }
}

type HookEvent = Extract<SessionEvent, { kind: 'hook' }>;
type ApprovalEvent = Extract<SessionEvent, { kind: 'approval' }>;
export type WorkStep = Extract<TimelineEntry, { type: 'tool' }> | Extract<TimelineEntry, { type: 'logs' }> | { type: 'allowed'; key: string; event: ApprovalEvent } | { type: 'event'; key: string; event: HookEvent } | { type: 'note'; key: string; text: string };
// ERZA allowed it at once by a rule, policy, trusted project or session grant; one a person answered, or any refusal, stays in the open.
export const autoAllowed = (e: ApprovalEvent): boolean => e.state === 'allowed' && (e.decidedBy === 'policy' || e.decidedBy === 'rule' || e.decidedBy === 'mcp');

export type ConversationEntry = { type: 'work'; key: string; steps: WorkStep[] } | Exclude<TimelineEntry, { type: 'tool' } | { type: 'logs' }>;

const shortText = (e: ConversationEntry | undefined, maxChars: number): e is { type: 'event'; key: string; event: Extract<SessionEvent, { kind: 'text' }> } =>
  e?.type === 'event' && e.event.kind === 'text' && e.event.text.length <= maxChars;

// A hook that refused stays in the open; one that only ran folds into the work group.
// Short narration between two runs of work folds in too, so a long run reads as one "Worked · N steps" line.
export function toConversation(items: TimelineEntry[], foldChars = 0): ConversationEntry[] {
  const out: ConversationEntry[] = [];
  for (const item of items) {
    const quietHook = item.type === 'event' && item.event.kind === 'hook' && !hookBlocked({ exitCode: item.event.exitCode, output: item.event.output });
    const quietAllowed = item.type === 'approval' && autoAllowed(item.event);
    if (item.type === 'tool' || item.type === 'logs' || quietHook || quietAllowed) {
      const last = out.at(-1);
      const step: WorkStep = item.type === 'approval' ? { type: 'allowed', key: item.key, event: item.event } : (item as WorkStep);
      if (last?.type === 'work') last.steps.push(step);
      else out.push({ type: 'work', key: `w${item.key}`, steps: [step] });
    } else out.push(item as ConversationEntry);
  }
  return foldChars > 0 ? foldNarration(out, foldChars) : out;
}

function foldNarration(entries: ConversationEntry[], maxChars: number): ConversationEntry[] {
  const out: ConversationEntry[] = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const last = out.at(-1);
    if (last?.type === 'work' && e.type === 'work') { last.steps.push(...e.steps); continue; }
    if (last?.type === 'work' && shortText(e, maxChars)) {
      let j = i;
      while (shortText(entries[j], maxChars)) j++;
      const next = entries[j];
      // Only real work swallows narration: a reply followed by nothing but a quiet hook is the answer.
      if (next?.type === 'work' && next.steps.some((s) => s.type === 'tool')) {
        for (const t of entries.slice(i, j)) if (shortText(t, maxChars)) last.steps.push({ type: 'note', key: t.key, text: t.event.text });
        i = j - 1;
        continue;
      }
    }
    out.push(e);
  }
  return out;
}

export const notesOf = (work: Extract<ConversationEntry, { type: 'work' }>): string | undefined =>
  work.steps.flatMap((s) => (s.type === 'note' ? [s.key] : [])).join(' ') || undefined;

// The last reply of each turn carries Copy and Remember; earlier ones in the same turn stay bare.
export function turnEnds(entries: ConversationEntry[]): Set<string> {
  const ends = new Set<string>();
  let found = false;
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.type !== 'event') continue;
    if (e.event.kind === 'prompt') found = false;
    else if (e.event.kind === 'text' && !found) { ends.add(e.key); found = true; }
  }
  return ends;
}

// The requests of a conversation, for jumping to the turn each one starts.
export const turnsOf = (entries: ConversationEntry[]): { key: string; text: string }[] =>
  entries.flatMap((e) => (e.type === 'event' && e.event.kind === 'prompt' ? [{ key: e.key, text: e.event.text }] : []));

export const skillOpened = (events: SessionEvent[], skillPath: string): boolean => skillOpenedAt(events, skillPath) !== null;
