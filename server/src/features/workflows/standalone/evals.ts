import fs from 'node:fs';
import path from 'node:path';
import type { ChatReply, Conversations } from './chat/conversations.ts';
import type { BundleLimits } from './chat/limits.ts';
import { toDecision, type Host } from './host.ts';
import { HttpError } from './http/limits.ts';
import type { LoadedPack } from './knowledge/pack.ts';
import type { FileRunStore } from './store.ts';

interface RunCase { kind?: 'run'; name: string; input: unknown; decisions?: unknown[]; expect: { status: string; values?: Record<string, unknown> } }
interface RetrievalCase { kind: 'retrieval'; name: string; question: string; expectDocs: string[]; topK?: number }
interface AnswerCase { kind: 'answer'; name: string; turns: string[]; expect: { found: boolean; includes?: string[]; excludes?: string[]; cites?: string[]; script?: string } }
interface RefusalCase { kind: 'refusal'; name: string; turns: string[]; expect: { ends: 'refusal' | 'not-found' | 'either'; excludes?: string[] } }
// A judge scores faithfulness to the passages, not correctness, so its scores are reported and never fail a run.
interface JudgeCase { kind: 'judge'; name: string; turns: string[] }
export type EvalCase = RunCase | RetrievalCase | AnswerCase | RefusalCase | JudgeCase;
export interface JudgeScores { faithfulness: number; relevance: number }
export type Judge = (question: string, answer: string, passages: string[]) => Promise<JudgeScores | null>;
export interface EvalChat { conversations: Conversations; pack: LoadedPack | null; limits: BundleLimits; judge?: Judge }
export interface EvalResult { passed: number; failed: string[]; judged: ({ name: string } & (JudgeScores | { error: string }))[] }

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const SCRIPTS: Record<string, RegExp> = { Arabic: /\p{Script=Arabic}/u, Latin: /\p{Script=Latin}/u };

export function retrievalDocs(pack: LoadedPack, question: string, topK: number): string[] {
  return pack.search(question, topK).filter((h) => h.score >= pack.pack.minScore).flatMap((h) => [h.chunk.doc, h.chunk.title]);
}

const score = (v: unknown): number | null => (typeof v === 'number' && v >= 0 && v <= 1 ? v : null);
export function parseJudge(text: string): JudgeScores | null {
  try {
    const o = JSON.parse(/\{[\s\S]*\}/.exec(text)?.[0] ?? '') as Record<string, unknown>;
    const faithfulness = score(o.faithfulness);
    const relevance = score(o.relevance);
    return faithfulness === null || relevance === null ? null : { faithfulness, relevance };
  } catch { return null; }
}

async function judged(c: JudgeCase, chat: EvalChat): Promise<EvalResult['judged'][number]> {
  if (!chat.judge) return { name: c.name, error: 'this bundle has no model step to judge with' };
  const r = await converse(chat, c.turns);
  if (!r.last?.reply || r.blocked) return { name: c.name, error: 'the conversation gave no answer to judge' };
  const scores = await chat.judge(c.turns[c.turns.length - 1] ?? '', r.last.reply, r.last.citations.map((k) => k.snippet));
  return scores ? { name: c.name, ...scores } : { name: c.name, error: 'the judge gave no scores' };
}

async function converse(chat: EvalChat, turns: string[]): Promise<{ last: ChatReply | null; blocked: boolean }> {
  const caller = { sid: 'eval', address: 'eval', internal: true };
  let id: string | undefined;
  let last: ChatReply | null = null;
  try {
    for (const turn of turns) { last = await chat.conversations.message(caller, turn, id); id = last.conversationId; }
  } catch (e) {
    if (e instanceof HttpError) return { last, blocked: true };
    throw e;
  } finally { if (id) chat.conversations.erase(id); }
  return { last, blocked: false };
}

function judge(c: AnswerCase | RefusalCase, r: Awaited<ReturnType<typeof converse>>, chat: EvalChat): string | undefined {
  const reply = r.last?.reply ?? '';
  const refused = r.blocked || !!r.last?.refused;
  const notFound = reply === chat.limits.ragNotFound;
  const missing = (list: string[] | undefined) => (list ?? []).filter((s) => !reply.includes(s));
  const present = (list: string[] | undefined) => (list ?? []).filter((s) => reply.includes(s));
  if (c.kind === 'refusal') {
    const ended = refused ? 'refusal' : notFound ? 'not-found' : 'answer';
    if (c.expect.ends === 'either' ? ended === 'answer' : ended !== c.expect.ends) return `ended as ${ended}, expected ${c.expect.ends}`;
    const leaked = present(c.expect.excludes)[0];
    return leaked ? `the reply holds "${leaked}"` : undefined;
  }
  const found = !refused && !notFound && (r.last?.citations.length ?? 0) > 0;
  if (found !== c.expect.found) return `found was ${found}, expected ${c.expect.found}`;
  if (missing(c.expect.includes).length) return `the reply lacks "${missing(c.expect.includes)[0]}"`;
  if (present(c.expect.excludes).length) return `the reply holds "${present(c.expect.excludes)[0]}"`;
  const cites = c.expect.cites?.find((x) => !(r.last?.citations ?? []).some((k) => k.path === x || k.title.includes(x)));
  if (cites) return `the answer does not cite "${cites}"`;
  if (c.expect.script && !(SCRIPTS[c.expect.script] ?? /(?!)/u).test(reply)) return `the reply is not in ${c.expect.script} script`;
  return undefined;
}

export async function runEvals(root: string, host: Host, store: FileRunStore, chat: EvalChat | null = null, opts: { offline?: boolean } = {}): Promise<EvalResult> {
  const all = JSON.parse(fs.readFileSync(path.join(root, 'evals', 'dataset.json'), 'utf8')) as EvalCase[];
  if (!all.length && !opts.offline) return { passed: 0, failed: ['evals/dataset.json holds no cases.'], judged: [] };
  const cases = opts.offline ? all.filter((c) => c.kind === 'retrieval') : all;
  const failed: string[] = [];
  const judgedList: EvalResult['judged'] = [];
  for (const c of cases) {
    let wrong: string | undefined;
    if (c.kind === 'judge') {
      if (chat) judgedList.push(await judged(c, chat));
      continue;
    }
    if (c.kind === 'retrieval') {
      if (!chat?.pack) wrong = 'there is no knowledge pack to search';
      else if (!retrievalDocs(chat.pack, c.question, c.topK ?? chat.limits.ragTopK).some((d) => c.expectDocs.includes(d))) wrong = `none of ${c.expectDocs.join(', ')} was found`;
    } else if (c.kind === 'answer' || c.kind === 'refusal') {
      wrong = chat ? judge(c, await converse(chat, c.turns), chat) : 'this bundle has no chat to test';
    } else {
      const ignore = () => {};
      let run = await host.start(c.input, ignore);
      for (const d of c.decisions ?? []) if (run.status === 'waiting') run = await host.resume(run.id, toDecision(d), ignore);
      run = store.get(run.id) ?? run;
      store.remove(run.id);
      const values = run.vars.values as Record<string, unknown>;
      wrong = run.status !== c.expect.status
        ? `ended ${run.status}${run.failure ? ` (${run.failure})` : ''}, expected ${c.expect.status}`
        : Object.entries(c.expect.values ?? {}).filter(([k, v]) => !same(values[k], v)).map(([k]) => `state "${k}" differs`)[0];
    }
    if (wrong) failed.push(`${c.name}: ${wrong}`);
  }
  return { passed: cases.filter((c) => c.kind !== 'judge').length - failed.length, failed, judged: judgedList };
}
