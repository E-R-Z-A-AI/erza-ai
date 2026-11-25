import type { KitTaskView } from '../../../../contracts/board.ts';
import type { Section, TaskRow } from '../../../../contracts/api.ts';

export interface PlainTask {
  ref: string; title: string; state: string; folder: string;
  goal: string; outOfScope: string; accept: string[]; writes: string[]; instructions: string; reason: string | null;
}

export const NO_REASON = 'No reason is written down yet. Ask the agent in a chat what it is waiting for.';

export const STATE_WORDS: Record<string, string> = {
  draft: 'Written down, not ready for an agent yet.',
  ready: 'Ready for an agent to pick up.',
  claimed: 'An agent has taken it and is about to start.',
  active: 'An agent is working on it now.',
  review: 'The work is finished and waits for your check.',
  done: 'Finished.',
  blocked: 'Stopped: it needs something from you.',
  cancelled: 'Called off.',
};

export const EVIDENCE_WORDS: Record<string, string> = {
  fresh: 'Its checks passed and nothing changed since.',
  stale: 'Its checks passed once, but files changed after that.',
  failed: 'Its last check failed.',
  none: 'No check has been run yet.',
};

const textOf = (sections: Section[], heading: string) => sections.find((s) => s.heading.toLowerCase() === heading)?.text ?? '';
export const bullets = (text: string): string[] => text.split(/\r?\n/).filter((l) => /^\s*[-*]\s+\S/.test(l)).map((l) => l.replace(/^\s*[-*]\s+/, '').trim());

export function fromRow(task: TaskRow): PlainTask {
  const d = task.detail;
  const s = d?.sections ?? [];
  return {
    ref: task.id, title: task.title, state: task.state, folder: d?.folder ?? '.agents/tasks',
    goal: textOf(s, 'goal'), outOfScope: textOf(s, 'out of scope'), accept: bullets(textOf(s, 'acceptance')), writes: d?.writes ?? [],
    instructions: d?.instructions ?? '', reason: d?.reason ?? null,
  };
}

export function fromKit(k: KitTaskView): PlainTask {
  return { ref: k.ref, title: k.title, state: k.state, folder: k.contract.split('/').slice(0, -1).join('/'), goal: k.goal, outOfScope: k.outOfScope, accept: k.accept, writes: k.writes, instructions: k.instructions, reason: k.reason };
}

const FENCE = '```';

// An agent's words are quoted, never spoken in the owner's voice.
export const agentQuote = (text: string): string => `The agent wrote:\n${FENCE}\n${text.split(FENCE).join("'''")}\n${FENCE}`;

export const continueDraft = (t: PlainTask): string => {
  const parts = [`Continue task ${t.ref}${t.title ? ` — ${t.title}` : ''}. Read ${t.folder}/CONTRACT.md, PROMPT.md and REPORT.md first, then carry on from its Progress.`];
  if (t.state === 'blocked' && t.reason) parts.push(agentQuote(t.reason));
  if (t.instructions) parts.push(`Owner's instructions for this task:\n${t.instructions}`);
  return parts.join('\n\n');
};

// Paths a scope request names, for the owner to accept or edit; nothing here is applied by itself.
export function pathsIn(text: string): string[] {
  const found = [...text.matchAll(/(?:^|[\s`'"(])((?:\.{0,2}\/)?[\w@.-]+(?:\/[\w@.*-]+)+\/?)(?=$|[\s`'")\],;:])/g)].map((m) => m[1]);
  const quoted = [...text.matchAll(/`([^`\s]+)`/g)].map((m) => m[1]).filter((q) => q.includes('.') || q.includes('/'));
  return [...new Set([...found, ...quoted].filter((x) => !x.includes('://')).map((x) => x.replace(/[.,;:]+$/, '').replace(/^\.\//, '')).filter(Boolean))].slice(0, 20);
}
