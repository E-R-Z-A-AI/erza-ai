import { Hono, type Context } from 'hono';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { CREDENTIAL_KEY, type Credential } from '../../shared/security.ts';
import type { BrowserActions } from './actions.ts';
import { BROWSER_VERBS, type BrowserVerb } from './classify.ts';
import type { BrowserProfiles } from './profiles.ts';
import type { BrowserOwner, BrowserSessions } from './sessions.ts';
import { checkedUrl } from './tabs.ts';

export interface ToolRouteDeps { config: Config; sessions: BrowserSessions; actions: BrowserActions; profiles: BrowserProfiles | null }

// The agent's browser tools. Only a session token reaches them, and the browser is always the session's own:
// the owner comes from the credential, so no id in the body can point at another agent's browser.
export function browserToolRoutes({ config, sessions, actions, profiles }: ToolRouteDeps): Hono {
  const app = new Hono();
  const opening = new Set<string>();
  const ownerOf = (c: Context) => {
    const credential = c.get(CREDENTIAL_KEY) as Credential | undefined;
    if (credential?.kind !== 'session') throw new HttpError('The browser tools are for an agent session; the person uses the ERZA page.', 403);
    return { kind: 'session' as const, id: credential.sessionId };
  };
  // A saved profile carries the person's sign-ins: the agent names it, the person agrees each time, and its content never reaches the agent.
  const profileFor = async (projectId: string, owner: BrowserOwner, name: unknown): Promise<string | undefined> => {
    if (name === undefined) return undefined;
    if (typeof name !== 'string' || !profiles) throw new HttpError('profile must be the name of a saved browser profile.', 422);
    const row = await profiles.byName(projectId, name);
    if (!row) throw new HttpError(`There is no browser profile named ${JSON.stringify(name)} in this project.`, 404);
    const shown = config.browserRefusalsShown;
    const where = row.authority.length ? `, signed in on ${row.authority.slice(0, shown).join(', ')}${row.authority.length > shown ? ' and more' : ''}` : '';
    if (!(await sessions.askBefore(owner, projectId, `The agent asks to open the ERZA browser with your saved profile ${JSON.stringify(row.name)}${where}.`))) throw new HttpError('The person did not allow opening this profile.', 403);
    return row.id;
  };

  app.post('/api/projects/:id/tools/browser/:verb', async (c) => {
    if (!config.browserEnabled) throw new HttpError('The agent browser is switched off in ERZA (ACC_BROWSER_ENABLED).', 403);
    const owner = ownerOf(c);
    const verb = c.req.param('verb') as BrowserVerb;
    if (!BROWSER_VERBS.includes(verb)) throw new HttpError(`There is no browser tool ${verb}.`, 404);
    const body = await readBody(c);
    let b = sessions.ownedBy(owner);
    if (verb === 'open' && b && body.profile !== undefined) throw new HttpError('A browser is open for this session already; close it before opening a saved profile.', 409);
    if (verb === 'open' && !b) {
      if (opening.has(owner.id)) throw new HttpError('A browser is being opened for this session already; wait for it.', 409);
      opening.add(owner.id);
      let url: string | undefined;
      try {
        url = body.url === undefined ? undefined : checkedUrl(body.url);
        b = await sessions.start(c.req.param('id'), owner, undefined, await profileFor(c.req.param('id'), owner, body.profile));
      } finally { opening.delete(owner.id); }
      const answer = await actions.run(b, 'open', url ? { url } : {});
      return c.json({ ...answer, text: `Opened the ERZA browser; the person can watch it and take over.\n${answer.text}` });
    }
    if (!b) throw new HttpError('No browser is open for this session; call browser_open first.', 409);
    if (b.projectId !== c.req.param('id')) throw new HttpError('This browser belongs to another project.', 403);
    return c.json(await actions.run(b, verb, body));
  });

  return app;
}
