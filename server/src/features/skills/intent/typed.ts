import type { SessionStage, SkillChoice, SkillIntentRefinement } from '../../../../../contracts/api.ts';
import type { DecisionAnswer, DecisionQuestion, DecisionService } from '../../models/index.ts';
import { keepWords } from './refiner.ts';

export interface TypedSkillOptions { threshold: number; timeoutMs: number; maxCandidates: number; maxSkills: number; descriptionChars: number; keepWords: boolean }
export interface TypedSkillInput { task: string; stage: SessionStage | null; candidates: SkillChoice[]; deterministic: SkillChoice[]; describe: (id: string) => string }

export function buildQuestions(input: TypedSkillInput, options: Pick<TypedSkillOptions, 'maxCandidates' | 'descriptionChars'>): { state: Record<string, unknown>; questions: Record<string, DecisionQuestion>; asked: SkillChoice[] } {
  const asked = input.candidates.slice(0, options.maxCandidates);
  const questions = Object.fromEntries(asked.map((k, i) => [`skill_${i}`, {
    type: 'noul' as const,
    instructions: `Would the skill "${k.name}" help with \`task\`? What the skill does: ${input.describe(k.id).slice(0, options.descriptionChars)}`,
  }]));
  return { state: { task: input.task, ...(input.stage ? { kind_of_work: input.stage } : {}) }, questions, asked };
}

const yes = (a: DecisionAnswer | undefined) => (a?.type === 'noul' ? a.noul : null);

export function interpret(answers: Record<string, DecisionAnswer>, asked: SkillChoice[], input: TypedSkillInput, options: TypedSkillOptions): Pick<SkillIntentRefinement, 'chosen' | 'noneNeeded'> | null {
  const odds = asked.map((k, i) => ({ k, p: yes(answers[`skill_${i}`]) }));
  if (odds.some((o) => o.p === null)) return null;
  const fits = odds.filter((o) => o.p! >= options.threshold).sort((a, b) => b.p! - a.p!).slice(0, options.maxSkills)
    .map(({ k, p }) => ({ ...k, reason: `fits this task (${Math.round(p! * 100)}%)` }));
  if (fits.length) {
    const chosen = options.keepWords ? keepWords(fits, input.deterministic) : fits;
    return { chosen, noneNeeded: false };
  }
  return odds.every((o) => o.p! <= 1 - options.threshold) ? { chosen: [], noneNeeded: true } : null;
}

export async function refineTyped(service: DecisionService, input: TypedSkillInput, options: TypedSkillOptions): Promise<SkillIntentRefinement | null> {
  if (!input.candidates.length) return null;
  const started = performance.now();
  const { state, questions, asked } = buildQuestions(input, options);
  const answers = await service.ask(state, questions, AbortSignal.timeout(options.timeoutMs)).catch(() => null);
  const result = answers && interpret(answers, asked, input, options);
  return result ? { ...result, model: service.id, fallback: null, reason: null, durationMs: Math.round(performance.now() - started), typed: true } : null;
}
