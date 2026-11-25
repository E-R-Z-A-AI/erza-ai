import { Hono } from 'hono';
import { z } from 'zod';
import type { ProposalPayloads } from '../../../../contracts/board-proposals.ts';
import type { BoardConfig } from '../../shared/config/board.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import type { Scope } from '../access/index.ts';
import type { Board } from './service.ts';
import { breakDown, type PlanStep } from './smart/breakdown.ts';
import type { SmartDeps } from './smart/model.ts';
import { answerQuestions, writeCard } from './smart/writer.ts';

export interface SmartRouteDeps {
  board: Board;
  config: BoardConfig;
  known: (projectId: string) => void;
  scope: Scope;
  smart: SmartDeps;
  // Why a step may not become a card (outside the project, a protected path), or null.
  stepProblem: (projectId: string, step: PlanStep) => string | null;
}

export function smartRoutes({ board, config, known, scope, smart, stepProblem }: SmartRouteDeps): Hono {
  const app = new Hono();
  const writer = { questionsMax: config.boardQuestionsMax, descriptionChars: config.boardDescriptionChars, criterionChars: config.boardCriterionChars, criteriaMax: config.boardCriteriaMax };
  const limits = { maxCards: config.boardBreakdownMaxCards, titleChars: config.boardTitleChars, descriptionChars: config.boardDescriptionChars, criterionChars: config.boardCriterionChars, linksMax: config.boardLinksMax };
  const on = () => { if (!config.boardSmart) throw new HttpError('ERZA\'s smart board actions are off (ACC_BOARD_SMART).', 409); };
  const card = async (projectId: string, id: string) => {
    known(projectId);
    const found = await board.cards.get(scope, projectId, id);
    if (!found) throw new HttpError('No such card in this project.', 404);
    return found;
  };
  const stored = async <T>(made: T | null): Promise<{ proposal: T }> => {
    if (!made) throw new HttpError('ERZA already proposed this, it was dismissed, or the board holds the most open proposals (ACC_BOARD_PROPOSAL_OPEN_MAX).', 409);
    return { proposal: made };
  };

  app.post('/api/projects/:id/board/cards/:cid/write', async (c) => {
    on();
    const target = await card(c.req.param('id'), c.req.param('cid'));
    return c.json(await stored(await board.proposals.sink.propose(await writeCard(smart, target, writer))), 201);
  });

  app.post('/api/projects/:id/board/breakdown', async (c) => {
    on();
    const projectId = c.req.param('id');
    known(projectId);
    const body = z.strictObject({ goal: z.string().trim().min(1).max(config.boardDescriptionChars), cardId: z.string().min(1).optional() }).safeParse(await readBody(c));
    if (!body.success) throw new HttpError('Send the goal as text, and optionally the card it belongs to.');
    const goalCard = body.data.cardId ? await card(projectId, body.data.cardId) : null;
    const made = await breakDown(smart, { projectId, goal: body.data.goal, cardId: goalCard?.id ?? null, cardVersion: goalCard?.version ?? null }, (s) => stepProblem(projectId, s), limits);
    return c.json(await stored(await board.proposals.sink.propose(made)), 201);
  });

  app.post('/api/projects/:id/board/proposals/:pid/answer', async (c) => {
    on();
    const projectId = c.req.param('id');
    known(projectId);
    const p = await board.proposals.get(scope, projectId, c.req.param('pid'));
    if (!p || p.kind !== 'write-card' || !p.cardId) throw new HttpError('No such card write-up in this project.', 404);
    const payload = p.payload as ProposalPayloads['write-card'];
    if (p.state !== 'open' || payload.stage !== 'questions') throw new HttpError('These questions are already answered or closed.', 409);
    const body = z.strictObject({ answers: z.array(z.string().max(config.boardCriterionChars)).max(payload.questions.length) }).safeParse(await readBody(c));
    if (!body.success) throw new HttpError(`Send one answer per question, each at most ${config.boardCriterionChars} characters.`);
    const target = await card(projectId, p.cardId);
    const draft = await answerQuestions(smart, target, payload.questions, body.data.answers, writer);
    await board.proposals.replacePayload(projectId, p.id, draft, target.version);
    return c.json({ proposal: await board.proposals.get(scope, projectId, p.id) });
  });

  return app;
}
