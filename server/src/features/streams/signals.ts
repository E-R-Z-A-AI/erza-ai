import type { StreamCommit, StreamLook } from '../../../../contracts/api.ts';

export interface StreamInput { id: string; status: string; agent: string; next: string; body: string; updated: string }
export interface OwnerEvent { kind: 'approval' | 'decision' | 'card' | 'answer'; at: string; text: string; label: string }
export interface SignalContext {
  tasks: { key: string; done: boolean }[];
  commits: StreamCommit[];
  agentEnded: boolean | null;
  ownerEvents: OwnerEvent[];
}

const TASK_ID = /\b(?:S-\d+\/)?T-\d+\b/g;

export function mentionedTasks(text: string): string[] {
  return [...new Set(text.match(TASK_ID) ?? [])];
}

function matchTasks(ids: string[], tasks: SignalContext['tasks']): { key: string; done: boolean }[] {
  const found = new Map<string, boolean>();
  for (const id of ids) for (const t of tasks) if (t.key === id || t.key.endsWith(`/${id}`)) found.set(t.key, t.done);
  return [...found].map(([key, done]) => ({ key, done }));
}

const short = (key: string) => key.replace(/^S-\d+\//, '');
const list = (items: string[]) => (items.length < 3 ? items.join(' and ') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function streamLook(stream: StreamInput, ctx: SignalContext): StreamLook {
  const since = Date.parse(stream.updated);
  const evidence: string[] = [];
  const strong: string[] = [];

  const tasks = matchTasks(mentionedTasks(`${stream.next}\n${stream.body}`), ctx.tasks);
  if (tasks.length && tasks.every((t) => t.done)) {
    const sentence = `${list(tasks.map((t) => short(t.key)))} ${tasks.length === 1 ? 'is' : 'are'} accepted`;
    strong.push(sentence);
    evidence.push(`${sentence}: ${tasks.map((t) => t.key).join(', ')}.`);
  } else if (tasks.length) {
    const open = tasks.filter((t) => !t.done).map((t) => t.key);
    evidence.push(`${open.join(', ')} ${open.length === 1 ? 'is' : 'are'} not accepted yet.`);
  }

  const latest = ctx.commits[0] ?? null;
  if (ctx.commits.length) evidence.push(`${plural(ctx.commits.length, 'commit')} since ${stream.updated} touched its paths; the latest is "${latest!.subject}".`);

  if (ctx.agentEnded === true) {
    if (ctx.commits.length) strong.push('its session has ended');
    evidence.push(`The session named in agent (${stream.agent}) has ended.`);
  }

  if (stream.status === 'waiting-owner' && Number.isFinite(since)) {
    const ids = [stream.id, ...mentionedTasks(`${stream.next}\n${stream.body}`)].map((s) => s.toLowerCase());
    const answered = ctx.ownerEvents.filter((e) => Date.parse(e.at) > since && ids.some((id) => e.text.toLowerCase().includes(id)));
    if (answered.length) {
      strong.push(`you have answered since (${answered[0].label})`);
      for (const e of answered.slice(0, 3)) evidence.push(`${e.label} on ${e.at.slice(0, 10)}.`);
    }
  }

  const finished = strong.length > 0;
  const tail = ctx.commits.length ? `, ${plural(ctx.commits.length, 'commit')} since` : '';
  const line = finished ? `Looks finished: ${strong.join(', ')}${tail}.` : '';
  return { id: stream.id, finished, line, evidence, commits: ctx.commits.length, latest };
}
