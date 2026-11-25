import { expect, it } from 'vitest';
import type { SessionEvent } from '../../contracts/api.ts';
import { toConversation, toTimeline } from '../../web/src/features/sessions/timeline.ts';
import { attachAllowed } from '../../web/src/features/sessions/allowedFold.ts';

let seq = 0;
const ev = (e: Record<string, unknown>) => ({ seq: ++seq, at: 't', turn: 1, ...e }) as unknown as SessionEvent;
const ask = (id: string, tool: string, summary: string, extra: Record<string, unknown> = {}) => ev({ kind: 'approval', approvalId: id, tool, summary, state: 'allowed', decidedBy: 'policy', reason: 'Allowed by your policy for read.', ...extra });
const call = (id: string, name: string, summary: string) => [ev({ kind: 'tool', phase: 'call', toolId: id, name, summary }), ev({ kind: 'tool', phase: 'result', toolId: id, name: '', summary: '', output: 'ok' })];
const workOf = (events: SessionEvent[]) => toConversation(toTimeline(events)).filter((e) => e.type === 'work').flatMap((e) => (e.type === 'work' ? e.steps : []));

it('folds an allowed request into its tool call, whichever came first', () => {
  const after = attachAllowed(workOf([...call('a', 'Bash', 'ls'), ask('1', 'Bash', 'ls'), ...call('b', 'Bash', 'pwd'), ask('2', 'Bash', 'pwd', { decidedBy: 'rule' })]));
  expect(after.map((i) => (i.type === 'tool' ? i.allowedBy : i.type))).toEqual(['allowed by policy', 'allowed by your rule']);
  const before = attachAllowed(workOf([ask('1', 'Bash', 'ls'), ...call('a', 'Bash', 'ls'), ask('2', 'Bash', 'pwd'), ...call('b', 'Bash', 'pwd')]));
  expect(before.map((i) => (i.type === 'tool' ? `${i.summary}:${i.allowedBy}` : i.type))).toEqual(['ls:allowed by policy', 'pwd:allowed by policy']);
});

it('leaves allowed requests with no tool beside them to fold into one line, and keeps a person-decided or denied one in the open', () => {
  const many = Array.from({ length: 195 }, (_, i) => ask(`m${i}`, 'Read', `f${i}`));
  const events = [...many, ask('p', 'Bash', 'rm x', { decidedBy: undefined }), ask('d', 'Bash', 'curl', { state: 'denied', decidedBy: 'floor' })];
  const entries = toConversation(toTimeline(events));
  expect(entries.filter((e) => e.type === 'approval').map((e) => (e.type === 'approval' ? e.event.approvalId : ''))).toEqual(['p', 'd']);
  expect(attachAllowed(workOf(events)).filter((s) => s.type === 'allowed')).toHaveLength(195);
});
