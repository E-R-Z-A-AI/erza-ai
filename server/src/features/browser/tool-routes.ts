import { Hono, type Context } from 'hono';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { CREDENTIAL_KEY, type Credential } from '../../shared/security.ts';
import type { BrowserActions } from './actions.ts';
import { BROWSER_VERBS, type BrowserVerb } from './classify.ts';
import type { BrowserSessions } from './sessions.ts';
import { checkedUrl } from './tabs.ts';

export interface ToolRouteDeps { config: Config; sessions: BrowserSessions; actions: BrowserActions }

// The agent's browser tools. Only a session token reaches them, and the browser is always the session's own:
// the owner comes from the credential, so no id in the body can point at another agent's browser.
export function browserToolRoutes({ config, sessions, actions }: ToolRouteDeps): Hono {
  const app = new Hono();
  const ownerOf = (c: Context) => {
    const credential = c.get(CREDENTIAL_KEY) as Credential | undefined;
    if (credential?.kind !== 'session') throw new HttpError('The browser tools are for an agent session; the person uses the ERZA page.', 403);
    return { kind: 'session' as const, id: credential.sessionId };
  };

  app.post('/api/projects/:id/tools/browser/:verb', async (c) => {
    if (!config.browserEnabled) throw new HttpError('The agent browser is switched off in ERZA (ACC_BROWSER_ENABLED).', 403);
    const owner = ownerOf(c);
    const verb = c.req.param('verb') as BrowserVerb;
    if (!BROWSER_VERBS.includes(verb)) throw new HttpError(`There is no browser tool ${verb}.`, 404);
    const body = await readBody(c);
    let b = sessions.ownedBy(owner);
    if (verb === 'open' && !b) {
      const url = body.url === undefined ? undefined : checkedUrl(body.url);
      b = await sessions.start(c.req.param('id'), owner);
      const answer = await actions.run(b, 'open', url ? { url } : {});
      return c.json({ ...answer, text: `Opened the ERZA browser; the person can watch it and take over.\n${answer.text}` });
    }
    if (!b) throw new HttpError('No browser is open for this session; call browser_open first.', 409);
    if (b.projectId !== c.req.param('id')) throw new HttpError('This browser belongs to another project.', 403);
    return c.json(await actions.run(b, verb, body));
  });

  return app;
}
