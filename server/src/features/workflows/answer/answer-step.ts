import type { AnswerFormat, Knowledge } from '../../../../../contracts/workflow-agent.ts';
import type { ChatMessage, Citation, KnowledgeAnswer } from '../../../../../contracts/workflow-chat.ts';
import type { WorkflowNode } from '../../../../../contracts/workflows.ts';
import { fenceUntrusted, withUntrustedNotice } from '../../../shared/untrusted.ts';
import type { KnowledgeHit } from '../engine/flow-port.ts';
import { searchIn } from '../engine/knowledge-scope.ts';
import { personal, text } from '../engine/step-access.ts';
import type { Outcome, StepExecutor } from '../engine/steps.ts';

interface AnswerConfig {
  question: string | { lang: string; src: string }; profileId: string; sources?: Knowledge[]; topK?: number; minScore?: number; format?: AnswerFormat; output: string;
  instructions?: string; history?: string; contextTurns?: number;
}

const NOT_FOUND = /^\s*NOT_FOUND\b/;
const LABEL_CHARS = 80;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const citationOf = (h: KnowledgeHit, chars: number): Citation => ({ sourceId: h.sourceId, project: h.projectId, path: h.ref, title: h.title, snippet: clip(h.snippet, chars), score: h.score });
const numbered = (hits: KnowledgeHit[]) => hits.map((h, i) => `[${i + 1}] ${h.ref}${h.projectId ? ` (project ${h.projectId})` : ''}\n${fenceUntrusted(h.snippet, h.ref, LABEL_CHARS)}`).join('\n\n');

// Only what the model pointed at counts as cited; an answer that points at nothing cites everything it was given.
function citedOf(answer: string, hits: KnowledgeHit[]): KnowledgeHit[] {
  const used = new Set([...answer.matchAll(/\[(\d{1,3})\]/g)].map((m) => Number(m[1]) - 1));
  const picked = hits.filter((_, i) => used.has(i));
  return picked.length ? picked : hits;
}

// The transcript holds the question being answered as its last user turn; the turns before it are the context.
function earlier(held: unknown, turns: number): ChatMessage[] {
  if (!Array.isArray(held) || turns < 1) return [];
  const list = held as ChatMessage[];
  const last = list.map((m) => m.role).lastIndexOf('user');
  return (last < 0 ? list : list.slice(0, last)).slice(-turns);
}

export const ANSWER_STEP: StepExecutor = {
  idempotent: true, step: 'model',
  run: async (ctx): Promise<Outcome> => {
    const c = (ctx.node as WorkflowNode).config as unknown as AnswerConfig;
    const f = personal(ctx);
    const q = text(ctx, c.question, 'the question');
    const min = c.minScore ?? f.limits.ragMinScore;
    const before = earlier(c.history ? ctx.vars.values[c.history] : undefined, c.contextTurns ?? f.limits.ragContextTurns);
    const lastUser = [...before].reverse().find((m) => m.role === 'user');
    const query = lastUser ? clip(`${q}\n${lastUser.text}`, f.limits.ragQueryChars) : clip(q, f.limits.ragQueryChars);
    const hits = (await searchIn(f, ctx.run.projectId, c.sources, query, c.topK ?? f.limits.ragTopK)).filter((h) => h.score >= min);
    const none = (costUsd?: number | null): Outcome => ({ port: 'next', writes: { [c.output]: { answer: c.format?.kind === 'structured' ? null : f.limits.ragNotFound, found: false, citations: [] } satisfies KnowledgeAnswer }, ...(costUsd === undefined ? {} : { costUsd }) });
    if (!hits.length) return none(undefined);
    const schema = c.format?.kind === 'structured' ? c.format.schema : null;
    const structured = schema ? await import('../agent/structured.ts') : null;
    const talk = before.length ? `\n\nConversation so far:\n${fenceUntrusted(before.map((m) => `${m.role === 'user' ? 'Visitor' : m.role === 'staff' ? 'Staff' : 'Assistant'}: ${m.text}`).join('\n'), 'conversation', LABEL_CHARS)}` : '';
    const user = withUntrustedNotice(`Sources:\n${numbered(hits)}${talk}\n\nQuestion:\n${fenceUntrusted(q, 'question', LABEL_CHARS)}`);
    const system = c.instructions ? `${f.limits.ragPrompt}\n\n${c.instructions}` : f.limits.ragPrompt;
    const out = await ctx.bindings.model({ ...ctx.request, profileId: c.profileId, system, prompt: structured && schema ? structured.withSchema(user, schema) : user });
    if (NOT_FOUND.test(out.text)) return none(out.costUsd);
    let answer: unknown = out.text.trim();
    if (structured && schema) {
      const read = structured.readAnswer(schema, out.text);
      if (!read.ok) throw new Error(`${ctx.node.id}: the answer did not match the fields. ${read.detail}`);
      answer = read.value;
    }
    const citations = (schema ? hits : citedOf(String(answer), hits)).map((h) => citationOf(h, f.limits.ragSnippetChars));
    return { port: 'next', writes: { [c.output]: { answer, found: true, citations } satisfies KnowledgeAnswer }, costUsd: out.costUsd, ...(out.tokens ? { tokens: out.tokens } : {}) };
  },
};
