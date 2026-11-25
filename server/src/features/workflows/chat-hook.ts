import { Hono } from 'hono';
import { HttpError } from '../../shared/http.ts';
import { checkSignature, NO_SUCH_WAIT, readSignedBody, refuser, replayGuard, type ResumeHookDeps } from './resume-hook.ts';
import { WEBHOOK_SIGNATURE } from './webhook.ts';
import { TERMINAL } from './engine/port.ts';
import type { WorkflowTriggers } from './triggers/index.ts';

export interface ChatHookDeps extends Omit<ResumeHookDeps, 'service'> { triggers: Pick<WorkflowTriggers, 'say' | 'conversation'>; messageChars: number }

// A chat a webhook started goes on over signed calls to its conversation (the run id): the secret is the one the Reply and wait step names.
export function chatHookRoutes(d: ChatHookDeps): Hono {
  const app = new Hono();
  const fresh = replayGuard(d.windowMs, d.now);

  async function secretOf(rid: string): Promise<{ secret: string } | null> {
    const run = await d.runs.get(rid);
    if (!run) return null;
    const nodes = (await d.workflows.version(run.workflowId, run.versionId)).definition.nodes.filter((n) => n.type === 'chat.reply_wait');
    const open = TERMINAL.includes(run.status) ? [] : (await d.runs.interruptsOf(rid, 'open')).map((i) => i.nodeId);
    const node = nodes.find((n) => open.includes(n.id)) ?? nodes.find((n) => (n.config as { secret?: string }).secret);
    const secret = (node?.config as { secret?: string } | undefined)?.secret;
    return secret ? { secret } : null;
  }

  app.post('/hooks/workflows/runs/:rid/message', async (c) => {
    const rid = c.req.param('rid');
    const refuse = refuser(d, `${rid}/message`);
    const raw = await readSignedBody(c, d, refuse);
    const found = await secretOf(rid);
    if (!found) return refuse(NO_SUCH_WAIT, 404);
    const delivery = await checkSignature(c, d, found.secret, raw, refuse);
    if (!fresh(c.req.header(WEBHOOK_SIGNATURE) ?? '')) return refuse('This delivery was already taken.', 409, 'webhook-replay');
    let message: unknown;
    try { message = (JSON.parse(raw) as { message?: unknown }).message; } catch { return refuse('The body is not valid JSON.', 400); }
    if (typeof message !== 'string' || !message.trim()) return refuse('message: the text the person sent.', 400);
    if (message.length > d.messageChars) return refuse(`A message is at most ${d.messageChars} characters.`, 400);
    try {
      const reply = await d.triggers.say(rid, message, `webhook:${delivery}`);
      d.audit?.(`${rid}/message: delivery ${delivery}`, 'accepted');
      return c.json(reply);
    } catch (e) { if (e instanceof HttpError) d.audit?.(`${rid}/message: ${e.message}`, 'refused'); throw e; }
  });

  app.get('/hooks/workflows/runs/:rid/conversation', async (c) => {
    const rid = c.req.param('rid');
    const refuse = refuser(d, `${rid}/conversation`);
    const found = await secretOf(rid);
    if (!found) return refuse(NO_SUCH_WAIT, 404);
    await checkSignature(c, d, found.secret, '', refuse);
    return c.json(await d.triggers.conversation(rid));
  });

  return app;
}
