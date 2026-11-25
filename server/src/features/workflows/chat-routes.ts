import { Hono, type Context } from 'hono';
import type { WorkflowChatTargetsResponse } from '../../../../contracts/workflows.ts';
import { HttpError, readBody, sentFrom } from '../../shared/http.ts';
import type { WorkflowTriggers } from './triggers/index.ts';

// here: the request came from the ERZA page on this computer.
export function chatRoutes(d: { triggers: Pick<WorkflowTriggers, 'chat' | 'chatTargets' | 'endHandoff'>; messageChars: number; here?: (c: Context) => boolean }): Hono {
  const app = new Hono();
  app.get('/api/workflow-chats', async (c) => c.json({ workflows: await d.triggers.chatTargets(c.req.query('project') || undefined) } satisfies WorkflowChatTargetsResponse));
  app.post('/api/workflows/:wid/chat', async (c) => {
    const body = await readBody(c);
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (!message) throw new HttpError('message: the text to send to the workflow.');
    if (message.length > d.messageChars) throw new HttpError(`A message is at most ${d.messageChars} characters.`);
    const messageId = typeof body.messageId === 'string' && /^[\w.:-]{1,128}$/.test(body.messageId) ? body.messageId : undefined;
    if (body.conversationId !== undefined && !(typeof body.conversationId === 'string' && /^[\w.:-]{1,128}$/.test(body.conversationId))) throw new HttpError('conversationId: the run id of the conversation to continue.');
    const conversationId = body.conversationId as string | undefined;
    const answer = await d.triggers.chat(c.req.param('wid'), message, messageId, conversationId, sentFrom(body.projectId), d.here?.(c) ?? false);
    if (!answer) throw new HttpError('No published workflow of that id starts on chat.', 404);
    return c.json(answer);
  });
  app.post('/api/workflow-runs/:rid/handoff', async (c) => {
    const body = await readBody(c);
    if (body.outcome !== 'back' && body.outcome !== 'timeout') throw new HttpError('outcome: back (staff ended it) or timeout (nobody answered).');
    return c.json(await d.triggers.endHandoff(c.req.param('rid'), body.outcome, 'person:test-panel'));
  });
  return app;
}
