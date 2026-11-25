import { Hono, type Context } from 'hono';
import type { DraftFromPromptResponse } from '../../../../../contracts/workflows.ts';
import { HttpError, readBody } from '../../../shared/http.ts';
import { LocalIdentity, PERSONAL_SCOPE } from '../../access/index.ts';
import type { ChatService } from '../../models/index.ts';
import type { ExpressionLanguage } from '../expression/port.ts';
import type { WorkflowStore } from '../store.ts';
import { draftWorkflow, type DraftSettings } from './generate.ts';
import { needsOf } from './needs.ts';

export interface DraftRouteDeps {
  store: Pick<WorkflowStore, 'createFrom' | 'createClient' | 'requireClient' | 'validate'>;
  lang: ExpressionLanguage;
  chat: () => { service: ChatService | null; cloud: boolean; problem: string | null };
  settings: DraftSettings & { promptChars: number; nameChars: number };
}

// The only door from a request in words to a workflow: it makes a draft and stops there; publishing and going live stay the person's.
export function draftRoutes({ store, lang, chat, settings }: DraftRouteDeps): Hono {
  const app = new Hono();
  const who = (c: Context) => { const a = new LocalIdentity().resolve(c); return a ? `${a.kind}:${a.id}` : 'unknown'; };
  app.post('/api/workflows/draft-from-prompt', async (c) => {
    const body = await readBody(c);
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt) throw new HttpError('prompt: what the workflow should do.');
    if (prompt.length > settings.promptChars) throw new HttpError(`A request is at most ${settings.promptChars} characters.`);
    const model = chat();
    if (!model.service) throw new HttpError(`Drafting a workflow needs a Chat model. ${model.problem ?? 'Set one up on the Models screen.'}`, 409);
    if (body.scope !== undefined && body.scope !== 'personal' && body.scope !== 'client') throw new HttpError('scope: personal or client.');
    const client = body.scope === 'client' ? (body.clientId === undefined && body.clientName !== undefined ? await store.createClient(body.clientName) : await store.requireClient(body.clientId)) : null;
    let drafted;
    try { drafted = await draftWorkflow(model.service, lang, prompt, settings); } catch (e) { throw new HttpError(`The Chat model did not answer: ${(e as Error).message}`, 502); }
    if (!drafted) throw new HttpError('The Chat model did not return a workflow. Try again or say it differently.', 502);
    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : prompt.replace(/\s+/g, ' ').slice(0, settings.nameChars);
    const made = await store.createFrom(name, client ? { kind: 'client', id: client.id } : PERSONAL_SCOPE, who(c), drafted.definition as never);
    const { calls, promptChars, replyChars } = drafted;
    return c.json({
      ...made, issues: store.validate(drafted.definition), needs: needsOf(drafted.definition), attempts: drafted.attempts,
      explanation: drafted.explanation || 'A draft was made from your request.', cost: { calls, promptChars, replyChars, cloud: model.cloud },
    } satisfies DraftFromPromptResponse, 201);
  });
  return app;
}
