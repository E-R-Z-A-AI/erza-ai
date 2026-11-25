import { z } from 'zod';
import type { NewProposal, ProposedCard } from '../../../../../contracts/board-proposals.ts';
import { HttpError } from '../../../shared/http.ts';
import { askFor, fenced, lastObject, type SmartDeps } from './model.ts';

export interface BreakdownLimits { maxCards: number; titleChars: number; descriptionChars: number; criterionChars: number; linksMax: number }
export interface PlanStep { title: string; files: string[]; check: string }
export interface BreakdownInput { projectId: string; goal: string; cardId: string | null; cardVersion: number | null }

const ASK = `Break the goal below into small steps an AI coding agent can do one at a time, in order.
Reply with JSON {"goal": "...", "steps": [{"title": "...", "files": ["path/inside/project"], "check": "how to tell the step is done"}]}. Reply with the JSON only.`;

const PLAN = z.object({
  steps: z.array(z.object({ title: z.string().trim().min(1), files: z.array(z.string().trim().min(1)).default([]), check: z.string().trim().min(1) })).min(1),
});

// Each step becomes a card that waits for the one before; a step naming a path outside the project or a protected one is dropped with its reason.
export function cardsFromSteps(steps: PlanStep[], problem: (step: PlanStep) => string | null, l: BreakdownLimits): { cards: ProposedCard[]; dropped: string[] } {
  const cards: ProposedCard[] = [];
  const dropped: string[] = [];
  for (const [i, step] of steps.entries()) {
    const why = problem(step);
    if (why) { dropped.push(`Step ${i + 1} (${step.title.slice(0, l.titleChars)}): ${why}`); continue; }
    if (cards.length >= l.maxCards) { dropped.push(`Step ${i + 1} (${step.title.slice(0, l.titleChars)}): over the limit of ${l.maxCards} cards (ACC_BOARD_BREAKDOWN_MAX_CARDS).`); continue; }
    cards.push({
      title: step.title.slice(0, l.titleChars), description: '', criteria: [step.check.slice(0, l.criterionChars)],
      files: step.files.slice(0, l.linksMax), dependsOn: cards.length ? [cards.length - 1] : [],
    });
  }
  return { cards, dropped };
}

export async function breakDown(d: SmartDeps, input: BreakdownInput, problem: (step: PlanStep) => string | null, l: BreakdownLimits): Promise<NewProposal<'breakdown'>> {
  const answer = await askFor(d, 'breakdown', input.projectId, `${ASK}\n\n${fenced(d, input.goal, 'goal')}`, PLAN, lastObject);
  const { cards, dropped } = cardsFromSteps(answer.steps, problem, l);
  if (!cards.length) throw new HttpError(`Every step was left out, so nothing was proposed: ${dropped.join(' ')}`, 409);
  const goal = input.goal.slice(0, l.descriptionChars);
  return {
    projectId: input.projectId, cardId: input.cardId, kind: 'breakdown', payload: { goal, cards, dropped },
    reason: `${cards.length} card(s) for the goal, each waiting for the one before.${dropped.length ? ` ${dropped.length} step(s) left out.` : ''}`,
    evidence: [{ note: `${answer.steps.length} step(s) proposed by the model` }],
    dedupeKey: `breakdown:${input.projectId}:${input.cardId ?? ''}:${input.cardVersion ?? ''}:${goal}`, basis: { cardVersion: input.cardVersion },
  };
}
