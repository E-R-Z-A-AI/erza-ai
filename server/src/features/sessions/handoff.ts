import type { SessionRecord } from '../../../../contracts/api.ts';
import { checkpoint, type CheckpointLimits } from './checkpoint.ts';
import { fenceUntrusted, withUntrustedNotice } from '../../shared/untrusted.ts';

export const HANDOFF_CONTINUE = 'Continue from where the previous session stopped.';
export const COMPACT_COMMAND = '/compact';

// The person's request and the agent's last text of each turn, oldest first; when the budget runs out the newest stay.
// copy: the separate copy the earlier session worked in, when the new one starts there too.
// record: the earlier session's handoff record, told before the transcript so a decision outlives the transcript budget.
export function handoffPreamble(from: SessionRecord, runtime: string, files: string[], limits: CheckpointLimits & { handoffContextChars: number; untrustedLabelChars: number }, copy?: string, record?: string): string {
  const turns = new Map<number, { asked?: string; said?: string }>();
  for (const e of from.events) {
    const t = turns.get(e.turn) ?? {};
    turns.set(e.turn, t);
    if (e.kind === 'prompt') t.asked = e.text;
    else if (e.kind === 'text' || (e.kind === 'result' && e.text)) t.said = e.text;
  }
  const lines = [...turns.values()].flatMap((t) => [...(t.asked ? [{ who: 'Person', text: t.asked }] : []), ...(t.said ? [{ who: 'Agent', text: t.said }] : [])]);
  const kept: string[] = [];
  let room = limits.handoffContextChars;
  for (const { who, text } of lines.toReversed()) {
    if (room <= 0) break;
    const part = text.length > room ? `…${text.slice(-room)}` : text;
    kept.unshift(who === 'Agent' ? `Agent:\n${fenceUntrusted(part, `reply from ${runtime}`, limits.untrustedLabelChars)}` : `Person: ${part}`);
    room -= who.length + 2 + text.length;
  }
  const shown = files.slice(0, limits.handoffFileLimit);
  return withUntrustedNotice([
    `You are taking over from an earlier ${runtime} session in this project, "${from.title}".`,
    ...(record ? [record] : []),
    `The conversation so far, oldest first${kept.length < lines.length ? ' (earlier turns left out)' : ''}:`,
    ...(copy ? [`It worked in a separate copy of the project (a git worktree) at ${copy}, not in the project folder. You work in that same copy, so the files it changed are here.`] : []),
    kept.join('\n\n') || '(nothing was said)',
    shown.length ? `Files it changed:\n${shown.map((f) => `- ${f}`).join('\n')}${files.length > shown.length ? `\n- and ${files.length - shown.length} more` : ''}` : 'It changed no files that ERZA could trace.',
    checkpoint(from, files, limits),
  ].join('\n\n'));
}
