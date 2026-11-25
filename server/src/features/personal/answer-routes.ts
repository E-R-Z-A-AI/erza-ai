import { Hono } from 'hono';
import { ANSWER_MARKS, type AnswerMark, type AnswerSummary, type PersonalAnswer, type PersonalStatus } from '../../../../contracts/personal.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { answerQuestion, type AnswerDeps } from './answer.ts';
import type { AnswerRecords, RecordScope } from './records.ts';

// One answering path for the quick box on Home and the Personal screen.
export function personalAnswerRoutes(deps: AnswerDeps & { questionChars: number; records: AnswerRecords; who: RecordScope }): Hono {
  const app = new Hono();
  app.get('/api/personal/status', async (c) => c.json((await deps.status()) satisfies PersonalStatus));
  app.post('/api/personal/answer', async (c) => {
    const body = await readBody(c);
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text) throw new HttpError('text: the question to answer.');
    if (text.length > deps.questionChars) throw new HttpError(`A question is at most ${deps.questionChars} characters.`);
    return c.json((await answerQuestion(text, deps)) satisfies PersonalAnswer);
  });
  app.post('/api/personal/answers/:id/mark', async (c) => {
    const { mark } = await readBody(c);
    if (!ANSWER_MARKS.includes(mark as AnswerMark)) throw new HttpError(`mark: one of ${ANSWER_MARKS.join(', ')}.`);
    if (!(await deps.records.mark(c.req.param('id'), mark as AnswerMark, deps.who))) throw new HttpError('No such answer.', 404);
    return c.json({ ok: true });
  });
  app.get('/api/personal/answers/summary', async (c) => c.json((await deps.records.summary(deps.who)) satisfies AnswerSummary));
  return app;
}
