import { z } from 'zod';
import type { BoardCard } from '../../../../../contracts/board.ts';
import type { NewProposal, ProposalPayloads } from '../../../../../contracts/board-proposals.ts';
import { askFor, fenced, lastObject, type SmartDeps } from './model.ts';

export interface WriterLimits { questionsMax: number; descriptionChars: number; criterionChars: number; criteriaMax: number }

const ASK = `You help write a work card for an AI coding agent. Read the card below.
If it does not say what done means, reply with JSON {"questions": ["..."]} holding at most QMAX short questions for the person.
Otherwise reply with JSON {"description": "...", "criteria": ["..."]}: a clear description of the work and acceptance criteria, each one checkable.
Reply with the JSON only.`;
const DRAFT = `You help write a work card for an AI coding agent. Read the card and the person's answers below.
Reply with JSON {"description": "...", "criteria": ["..."]}: a clear description of the work and acceptance criteria, each one checkable. Reply with the JSON only.`;

const cardText = (card: BoardCard) => [`Title: ${card.title}`, card.description && `Description: ${card.description}`, ...card.criteria.map((c) => `Criterion: ${c.text}`)].filter(Boolean).join('\n');

function schemas(l: WriterLimits) {
  const draft = z.object({ description: z.string().trim().min(1).max(l.descriptionChars), criteria: z.array(z.string().trim().min(1).max(l.criterionChars)).min(1) })
    .transform((d) => ({ stage: 'draft' as const, description: d.description, criteria: d.criteria.slice(0, l.criteriaMax) }));
  const questions = z.object({ questions: z.array(z.string().trim().min(1).max(l.criterionChars)).min(1) })
    .transform((q) => ({ stage: 'questions' as const, questions: q.questions.slice(0, l.questionsMax) }));
  return { first: z.union([draft, questions]), draft };
}

const proposal = (card: BoardCard, payload: ProposalPayloads['write-card']): NewProposal<'write-card'> => ({
  projectId: card.projectId, cardId: card.id, kind: 'write-card', payload,
  reason: payload.stage === 'questions' ? 'The card does not say yet what done means, so ERZA asks first.' : 'A fuller description and checkable criteria for this card.',
  evidence: [{ note: `card ${card.number}, version ${card.version}` }],
  dedupeKey: `write-card:${card.id}:${card.version}`, basis: { cardVersion: card.version },
});

// The card's own words go to the model as data only; what comes back is a proposal, never a change.
export async function writeCard(d: SmartDeps, card: BoardCard, l: WriterLimits): Promise<NewProposal<'write-card'>> {
  const s = schemas(l);
  const payload = await askFor(d, 'writer', card.projectId, `${ASK.replace('QMAX', String(l.questionsMax))}\n\n${fenced(d, cardText(card), 'card')}`, s.first, lastObject);
  return proposal(card, payload);
}

export async function answerQuestions(d: SmartDeps, card: BoardCard, questions: string[], answers: string[], l: WriterLimits): Promise<ProposalPayloads['write-card']> {
  const qa = questions.map((q, i) => `Question: ${q}\nAnswer: ${answers[i] ?? ''}`).join('\n\n');
  return askFor(d, 'writer', card.projectId, `${DRAFT}\n\n${fenced(d, cardText(card), 'card')}\n\n${fenced(d, qa, 'answers')}`, schemas(l).draft, lastObject);
}
