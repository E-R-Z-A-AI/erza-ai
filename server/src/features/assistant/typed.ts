import type { AssistantDecision, AssistantRoute, TypedSkip } from '../../../../contracts/api.ts';
import type { DecisionAnswer, DecisionQuestion, DecisionService } from '../models/index.ts';
import { ROUTE_TARGETS, type Catalog, type Target, type TargetKind } from './catalog.ts';
import type { Decided } from './decide.ts';

export interface TypedOptions { threshold: number; timeoutMs: number; maxCandidates: number }

const ROUTES: Record<AssistantRoute, string> = {
  answer: 'The person asks a question, greets, thanks, wants to know what something is or what ERZA can do, or the request is unclear or leaves out what it is about.',
  session: 'The person wants real work done by an agent: build, fix, change, write, review, research or summarise files, browse the web, open a browser or a program, or run something.',
  skill: 'The person wants to see or open a named skill.',
  schedule: 'The person wants to see or open a named schedule.',
  open: 'The person wants to go to a screen of the app or to a project.',
};
const KINDS: { kind: TargetKind; noun: string }[] = [
  { kind: 'project', noun: 'project' }, { kind: 'skill', noun: 'skill' }, { kind: 'schedule', noun: 'schedule' }, { kind: 'view', noun: 'screen' },
];

export interface Asked { state: Record<string, unknown>; questions: Record<string, DecisionQuestion>; keys: Record<TargetKind, string[]> }

export function buildQuestions(text: string, catalog: Catalog, current: string | null, maxCandidates: number): Asked {
  const questions: Record<string, DecisionQuestion> = {
    route: { type: 'choice', instructions: 'What does the person want ERZA to do with `request`?', criteria: ROUTES },
  };
  const keys = {} as Record<TargetKind, string[]>;
  for (const { kind, noun } of KINDS) {
    keys[kind] = catalog.keys(kind).slice(0, maxCandidates);
    if (!keys[kind].length) continue;
    questions[`${kind}_named`] = { type: 'noul', instructions: `Does \`request\` name one ${noun} of the ones listed in \`${kind}s\`, or clearly mean one of them?` };
    if (keys[kind].length > 1) questions[`${kind}_which`] = { type: 'choice', instructions: `Which ${noun} does \`request\` mean?`, criteria: Object.fromEntries(keys[kind].map((k) => [k, catalog.targets.get(k)!.name])) };
  }
  const state = { request: text, ...(current ? { open_project: current } : {}), ...Object.fromEntries(KINDS.filter(({ kind }) => keys[kind].length).map(({ kind }) => [`${kind}s`, keys[kind].map((k) => catalog.targets.get(k)!.name)])) };
  return { state, questions, keys };
}

const top = (a: DecisionAnswer | undefined): { key: string; p: number } | null => (a?.type === 'choice' ? { key: a.choice, p: a.probabilities[a.choice] ?? 0 } : null);

function named(answers: Record<string, DecisionAnswer>, asked: Asked, kind: TargetKind, catalog: Catalog, threshold: number): Target | null {
  const yes = answers[`${kind}_named`];
  if (yes?.type !== 'noul' || yes.noul < threshold) return null;
  const only = asked.keys[kind].length === 1 ? { key: asked.keys[kind][0]!, p: 1 } : top(answers[`${kind}_which`]);
  if (!only || only.p < threshold || !asked.keys[kind].includes(only.key)) return null;
  const target = catalog.targets.get(only.key);
  return target?.kind === kind ? target : null;
}

export function interpret(answers: Record<string, DecisionAnswer>, asked: Asked, catalog: Catalog, current: Target | null, threshold: number, home: () => Target | null = () => current): { decision: AssistantDecision; target: Target | null } | TypedSkip {
  if (Object.entries(asked.questions).some(([k, q]) => answers[k] && answers[k].type !== q.type)) return 'failed';
  const route = top(answers.route);
  if (!route || !Object.hasOwn(ROUTES, route.key) || typeof route.p !== 'number') return 'failed';
  if (route.p < threshold) return 'low-confidence';
  const chosen = route.key as AssistantRoute;
  const reason = `The Decisions model read this as ${chosen}.`;
  const done = (target: Target | null) => ({ decision: { route: chosen, confidence: route.p, reason, ...(target ? { target: target.id } : {}) } satisfies AssistantDecision, target });
  const kinds = ROUTE_TARGETS[chosen];
  if (!kinds) return done(null);
  const found = kinds.map((k) => named(answers, asked, k, catalog, threshold)).find((t) => t !== null) ?? (chosen === 'session' ? home() : null);
  return found ? done(found) : 'no-target';
}

export type TypedOutcome = { decided: Decided } | { skipped: TypedSkip };

export async function decideTyped(service: DecisionService, text: string, catalog: Catalog, current: Target | null, options: TypedOptions, home: () => Target | null = () => current): Promise<TypedOutcome> {
  const started = Date.now();
  const asked = buildQuestions(text, catalog, current?.name ?? null, options.maxCandidates);
  const answers = await service.ask(asked.state, asked.questions, AbortSignal.timeout(options.timeoutMs)).catch(() => null);
  if (!answers) return { skipped: 'failed' };
  let result: ReturnType<typeof interpret>;
  try { result = interpret(answers, asked, catalog, current, options.threshold, home); } catch { return { skipped: 'failed' }; }
  if (typeof result === 'string') return { skipped: result };
  return { decided: { ...result, ms: Date.now() - started, fallback: null, guess: null } };
}
