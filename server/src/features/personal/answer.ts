import type { PersonalAnswer, PersonalAnswerSource, PersonalStatus, QuestionKind } from '../../../../contracts/personal.ts';
import { byScore, type KnowledgeSource, type SourceScope } from '../knowledge/index.ts';
import type { ChatService } from '../models/index.ts';
import { NEEDS_MODEL, QUESTION_KINDS, routeQuestion, type RouteRule } from './router.ts';

export interface UsedBy { id: string; label: string; kind: string; projects: { id: string; name: string }[] }
export interface AnswerLimits { personalStatusLimit: number; personalAnswerTimeoutMs: number; personalAnswerMaxTokens: number }
export interface AnswerDeps {
  rules: readonly RouteRule[];
  status: () => Promise<PersonalStatus>;
  // Shared libraries and services whose name is the term, with the projects that use them (the graph).
  usedBy: (term: string) => Promise<UsedBy[]>;
  // Recall reads through the knowledge source contract (spec 07), within the projects the person can see.
  recall: { sources: () => KnowledgeSource[]; scope: () => SourceScope; label?: (projectId: string | null) => string | null };
  chat: () => ChatService | null;
  limits: AnswerLimits;
  // Keeps what the answer cost, for the marks; its failure never costs the person the answer.
  keep?: (question: string, answer: PersonalAnswer) => Promise<string>;
}

const NO_MODEL = 'No model answered, so ERZA lists what it found instead. Set a chat model under Models for a written answer.';
const STOP = new Set(['which', 'what', 'who', 'projects', 'project', 'repos', 'repo', 'use', 'uses', 'using', 'have', 'has', 'need', 'needs', 'depend', 'depends', 'on', 'the', 'a', 'an', 'my', 'of', 'in', 'do', 'does',
  'أي', 'اي', 'شو', 'ما', 'انو', 'مشاريع', 'المشاريع', 'مشروع', 'المشروع', 'تستخدم', 'بتستخدم', 'يستخدم', 'بيستخدم', 'فيها', 'فيه', 'عليها', 'تعتمد', 'بتعتمد', 'على', 'في', 'من']);
const termsOf = (text: string) => [...new Set(text.toLowerCase().split(/[^\p{L}\p{N}@._/-]+/u).map((w) => w.replace(/^[.?!,]+|[.?!,]+$/g, '')).filter((w) => w.length > 1 && !STOP.has(w)))];
const list = (items: string[], limit: number) => items.slice(0, limit).map((i) => `- ${i}`).join('\n') + (items.length > limit ? `\n- and ${items.length - limit} more` : '');

async function classify(chat: ChatService, text: string, limits: AnswerLimits): Promise<QuestionKind | null> {
  const reply = await chat.complete([
    { role: 'system', content: `Classify the person's question as one of: status (what is waiting, running or finished), recall (an earlier decision or conversation), cross-project (which projects share a library, service or setting), reasoning (planning or judgement across work). Reply with JSON {"kind": "..."}.` },
    { role: 'user', content: text },
  ], { json: { type: 'object', properties: { kind: { enum: [...QUESTION_KINDS] } }, required: ['kind'], additionalProperties: false }, maxTokens: 30, signal: AbortSignal.timeout(limits.personalAnswerTimeoutMs) }).catch(() => null);
  try { const kind = reply ? (JSON.parse(reply) as { kind?: string }).kind : null; return QUESTION_KINDS.includes(kind as QuestionKind) ? kind as QuestionKind : null; } catch { return null; }
}

const isolate = (s: string) => `⁨${s}⁩`;

export function statusText(s: PersonalStatus, limit: number): { text: string; sources: PersonalAnswerSource[] } {
  const line = (i: PersonalStatus['waiting'][number]) => `${isolate(i.title)}${i.project ? ` (${isolate(i.project)})` : ''}${i.status ? `: ${i.status}` : ''}`;
  const parts = [
    s.waitingTotal ? `Waiting for you (${s.waitingTotal}):\n${list(s.waiting.map(line), limit)}` : 'Nothing is waiting for you.',
    s.running.length ? `Running (${s.running.length}):\n${list(s.running.map(line), limit)}` : 'Nothing is running.',
    s.finished.length ? `Finished recently:\n${list(s.finished.map(line), limit)}` : '',
  ].filter(Boolean);
  const sources = [...s.running, ...s.finished].filter((i) => i.sessionId).slice(0, limit).map((i) => ({ kind: 'session' as const, ref: i.sessionId!, label: i.title, ...(i.projectId ? { projectId: i.projectId } : {}) }));
  return { text: parts.join('\n\n'), sources: [{ kind: 'store', ref: 'inbox', label: 'Inbox' }, ...sources] };
}

const kindOf = (sourceId: string): PersonalAnswerSource['kind'] => (sourceId === 'session-search' ? 'session' : sourceId === 'graph' ? 'graph' : 'knowledge');

async function recalled(text: string, recall: AnswerDeps['recall'], limit: number) {
  const scope = recall.scope();
  const hits = (await Promise.all(recall.sources().map((s) => s.search(text, scope, limit)))).flat();
  return byScore(hits, limit).map((h) => {
    const where = recall.label?.(h.projectId);
    return { kind: kindOf(h.sourceId), ref: h.ref, label: where ? `${h.title} (${where})` : h.title, line: h.snippet.replace(/\s+/g, ' ').trim(), projectId: h.projectId };
  });
}

export async function answerQuestion(text: string, deps: AnswerDeps): Promise<PersonalAnswer> {
  const answer = await produce(text, deps);
  const recordId = await deps.keep?.(text, answer).catch(() => undefined);
  return recordId ? { ...answer, recordId } : answer;
}

// The cheapest path that can answer: ERZA's own records first, a model only where the answer must be written.
async function produce(text: string, deps: AnswerDeps): Promise<PersonalAnswer> {
  const started = Date.now();
  const chat = deps.chat();
  const ruled = routeQuestion(text, deps.rules);
  const modelKind = ruled ? null : chat ? await classify(chat, text, deps.limits) : null;
  const route: QuestionKind = ruled?.kind ?? modelKind ?? 'reasoning';
  const routedBy = ruled ? 'rule' : modelKind ? 'model' : 'fallback';
  const done = (a: Omit<PersonalAnswer, 'route' | 'routedBy' | 'latencyMs'>): PersonalAnswer => ({ ...a, route, routedBy, latencyMs: Date.now() - started });
  const limit = deps.limits.personalStatusLimit;

  if (route === 'status') return done({ ...statusText(await deps.status(), limit), modelFree: true, warning: null, next: null });

  if (route === 'cross-project') {
    const found = (await Promise.all(termsOf(text).map((t) => deps.usedBy(t)))).flat().filter((u) => u.projects.length);
    const unique = [...new Map(found.map((u) => [u.id, u])).values()];
    if (!unique.length) return done({ text: 'No project in the graph names that library or service. The graph reads manifests, Compose files and settings names; a project added recently may still be read.', sources: [], modelFree: true, warning: null, next: null });
    const lines = unique.map((u) => `${u.label} (${u.kind}): ${u.projects.map((p) => p.name).join(', ')}`);
    const sources = unique.flatMap((u) => u.projects.map((p) => ({ kind: 'graph' as const, ref: `project:${p.id}`, label: p.name, projectId: p.id })));
    return done({ text: `From the graph:\n${list(lines, limit)}`, sources: [...new Map(sources.map((s) => [s.ref, s])).values()], modelFree: true, warning: null, next: null });
  }

  if (route === 'recall') {
    const found = await recalled(text, deps.recall, limit);
    const sources = found.map((f) => ({ kind: f.kind, ref: f.ref, label: f.label, ...(f.projectId ? { projectId: f.projectId } : {}) }));
    if (!found.length) return done({ text: 'Nothing in your past conversations matches that.', sources, modelFree: true, warning: null, next: null });
    const excerpts = found.map((f, i) => `[${i + 1}] ${f.label}: ${f.line}`).join('\n');
    const written = chat ? await chat.complete([
      { role: 'system', content: 'Answer the person\'s question from these excerpts of their past conversations only. Cite excerpts as [n]. If they do not answer it, say so.' },
      { role: 'user', content: `${text}\n\nExcerpts:\n${excerpts}` },
    ], { maxTokens: deps.limits.personalAnswerMaxTokens, signal: AbortSignal.timeout(deps.limits.personalAnswerTimeoutMs) }).catch(() => null) : null;
    return written
      ? done({ text: written, sources, modelFree: false, warning: null, next: null })
      : done({ text: `Found in your past conversations:\n${excerpts}`, sources, modelFree: true, warning: NO_MODEL, next: null });
  }

  // Reasoning needs a conversation on the configured model; without one, ERZA says what it has.
  if (chat) return done({ text: 'This needs a conversation: it will start from your projects and what is going on in them.', sources: [], modelFree: true, warning: null, next: 'conversation' });
  const facts = statusText(await deps.status(), limit);
  return done({ text: `Here is what ERZA can see without a model:\n\n${facts.text}`, sources: facts.sources, modelFree: true, warning: NEEDS_MODEL.reasoning ? NO_MODEL : null, next: null });
}
