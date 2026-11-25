import type { SessionRecord } from '../../../../../contracts/api.ts';
import { redactSecrets } from '../../../shared/redact.ts';
import { foldedTerms, foldText, isSlashCommand } from '../../../shared/text.ts';

// What one record says about itself, apart from the trial's counting facts; cached with them by the record's stamp.
export interface OwnFacts { provider: string; scheduled: boolean; words: Set<string>; followUps: number[]; workLeft: string | null }

const fold = (t: string) => foldText(t).replace(/[’‘]/g, "'");

export function finalReply(r: SessionRecord): string {
  const last = r.events.filter((e) => e.turn === r.turn);
  const result = last.findLast((e) => e.kind === 'result');
  return (result?.kind === 'result' && result.text) || last.findLast((e) => e.kind === 'text')?.text || '';
}

// The sentence around the first phrase found, as the reply wrote it.
export function workLeftIn(reply: string, phrases: string[], chars: number): string | null {
  const folded = fold(reply);
  for (const p of phrases) {
    const at = folded.indexOf(fold(p));
    if (at < 0) continue;
    const from = Math.max(0, reply.lastIndexOf('\n', at) + 1, at - chars);
    const to = Math.min(reply.length, ...[reply.indexOf('\n', at), at + p.length + chars].filter((n) => n >= 0));
    return redactSecrets(reply.slice(from, to).trim()).text;
  }
  return null;
}

// Gaps between a turn's result and the person's next words in the same conversation.
function followUps(r: SessionRecord): number[] {
  const gaps: number[] = [];
  let replied: number | null = null;
  for (const e of r.events) {
    if (e.kind === 'result') replied = Date.parse(e.at);
    else if (e.kind === 'prompt' && replied !== null && !isSlashCommand(e.text)) { gaps.push(Date.parse(e.at) - replied); replied = null; }
  }
  return gaps;
}

export function ownOf(r: SessionRecord, phrases: string[], snippetChars: number): OwnFacts {
  const first = r.events.find((e) => e.kind === 'prompt');
  return {
    provider: r.provider,
    scheduled: Boolean(r.scheduleId || r.unattended),
    words: new Set(first?.kind === 'prompt' ? foldedTerms(first.text) : []),
    followUps: followUps(r),
    workLeft: workLeftIn(finalReply(r), phrases, snippetChars),
  };
}
