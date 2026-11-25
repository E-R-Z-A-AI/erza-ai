import { TASK_KINDS, WORK_SIZES, type RoutingPolicy, type TaskKind, type TypedReading, type WorkRequest, type WorkSize } from '../../../../../contracts/api.ts';
import { fenceUntrusted } from '../../../shared/untrusted.ts';
import type { DecisionAnswer, DecisionQuestion } from '../../models/index.ts';
import { rankOf } from '../policy/tiers.ts';
import type { Read, RouterDeps } from './types.ts';

const KIND_TEXT: Record<TaskKind, string> = {
  question: 'asks something to be answered', summary: 'asks for a summary, translation or rewrite of given text', write: 'asks for new writing such as an email or a report',
  review: 'asks for a review or an audit', plan: 'asks for a plan or a design', research: 'asks for research or a comparison', change: 'asks to change files or run commands', unknown: 'none of these',
};
const LEVELS = ['a single lookup or one-line answer', 'a small, local piece of work', 'a medium piece of work in a few places', 'a large change across one area', 'an architecture-level change across the system'];
const SIZE_OF_LEVEL: WorkSize[] = [WORK_SIZES[0], WORK_SIZES[0], WORK_SIZES[1], WORK_SIZES[2], WORK_SIZES[3]];

export interface TypedResult { read: Read; ambiguous: boolean; typed: TypedReading }

const noul = (a: DecisionAnswer | undefined): number | null => (a?.type === 'noul' && Number.isFinite(a.noul) ? a.noul : null);

function questions(text: string, declared: TaskKind | undefined, files: number): { state: unknown; questions: Record<string, DecisionQuestion> } {
  return {
    state: { request: text, ...(declared ? { declared_kind: declared } : {}), files_named: files },
    questions: {
      kind: { type: 'choice', instructions: 'What kind of work does `request` ask for?', criteria: KIND_TEXT },
      changes: { type: 'noul', instructions: 'Does `request` ask to change files or run commands, not only to answer?' },
      critical: { type: 'noul', instructions: 'Does `request` concern security, sign-in, payments, deleting or migrating data, production, or secrets?' },
      difficulty: { type: 'score', instructions: 'How hard is `request`?', criteria: LEVELS },
      ambiguous: { type: 'noul', instructions: 'Does `request` leave out what it is about or what done means?' },
    },
  };
}

// Optional help that can only raise: a timeout, a bad answer or a low probability leaves the rule-based reading as it is.
export async function typedReading(deps: RouterDeps, req: WorkRequest, read: Read, policy: RoutingPolicy): Promise<TypedResult | null> {
  const c = deps.config;
  const service = c.routingDecisions ? deps.decisions() : null;
  if (!service) return null;
  const started = Date.now();
  const skip = (why: NonNullable<TypedReading['skipped']>): TypedResult => ({ read, ambiguous: false, typed: { model: service.id, ms: Date.now() - started, answers: {}, skipped: why } });
  const ask = questions(fenceUntrusted(req.text, 'request', c.untrustedLabelChars), req.kind, req.files ?? req.writes?.length ?? 0);
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), c.routingDecisionsTimeoutMs);
  let answers: Record<string, DecisionAnswer>;
  try { answers = await service.ask(ask.state, ask.questions, abort.signal); } catch { return skip(abort.signal.aborted ? 'timeout' : 'failed'); } finally { clearTimeout(timer); }
  if (Object.entries(ask.questions).some(([k, q]) => answers[k] && answers[k]!.type !== q.type)) return skip('failed');

  const out: Record<string, { value: string | number; p: number; used: boolean }> = {};
  let next: Read = { ...read };
  const target = (kind: TaskKind, size: WorkSize) => rankOf(policy, policy.table[kind][size]);
  const k = answers.kind;
  if (k?.type === 'choice' && (TASK_KINDS as readonly string[]).includes(k.choice)) {
    const p = k.probabilities[k.choice] ?? 0;
    const proposed = k.choice as TaskKind;
    const fills = read.kind === 'unknown' && p >= c.routingDecisionsThreshold;
    const raises = proposed !== read.kind && p >= c.routingDecisionsOverrideThreshold && target(proposed, next.size) > target(read.kind, next.size);
    const used = (fills || raises) && target(proposed, next.size) >= target(read.kind, next.size);
    out.kind = { value: proposed, p, used };
    if (used) next = { ...next, kind: proposed, kindWhy: 'the Decisions model read it that way' };
  }
  const changes = noul(answers.changes);
  if (changes !== null) {
    const used = changes >= c.routingDecisionsCriticalThreshold && (next.kind === 'question' || next.kind === 'summary');
    out.changes = { value: changes, p: changes, used };
    if (used) next = { ...next, kind: 'change', kindWhy: 'it asks to change things, not only to answer' };
  }
  const critical = noul(answers.critical);
  if (critical !== null) {
    const used = critical >= c.routingDecisionsCriticalThreshold && !next.critical;
    out.critical = { value: critical, p: critical, used };
    if (used) next = { ...next, critical: true };
  }
  const d = answers.difficulty;
  if (d?.type === 'score' && Number.isFinite(d.score)) {
    const level = Math.min(LEVELS.length - 1, Math.max(0, Math.round(d.score)));
    const p = Math.max(0, ...Object.values(d.probabilities));
    const size = SIZE_OF_LEVEL[level]!;
    const used = p >= c.routingDecisionsThreshold && WORK_SIZES.indexOf(size) > WORK_SIZES.indexOf(next.size);
    out.difficulty = { value: level, p, used };
    if (used) next = { ...next, size, sizeWhy: 'the Decisions model rated it harder' };
  }
  const amb = noul(answers.ambiguous);
  const ambiguous = amb !== null && amb >= c.routingDecisionsThreshold;
  if (amb !== null) out.ambiguous = { value: amb, p: amb, used: ambiguous };
  return { read: next, ambiguous, typed: { model: service.id, ms: Date.now() - started, answers: out, skipped: null } };
}
