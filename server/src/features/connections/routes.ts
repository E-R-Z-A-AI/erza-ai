import { Hono } from 'hono';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { readCapped } from '../../shared/read-capped.ts';
import { ServiceSchema, problemsOf } from './definition.ts';
import type { Connections } from './index.ts';
import { CALLBACK_PATH } from './oauth.ts';
import { fromOpenApi, SpecError } from './openapi.ts';
import { parseSpecText } from './spec-text.ts';
import { isPostman, postmanToOpenApi } from './postman.ts';

const str = (v: unknown, what: string, max: number): string => {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw new HttpError(`${what} is required (up to ${max} characters).`);
  return v.trim();
};
const esc = (s: string) => s.replace(/[<>&"]/g, '');

async function readSpec(c: Config, body: Record<string, unknown>, fetchFn: typeof fetch): Promise<{ spec: unknown; sourceUrl?: string }> {
  if (typeof body.url === 'string' && body.url) {
    if (!/^https?:\/\//i.test(body.url)) throw new HttpError('The address must start with http:// or https://.');
    let text: string;
    try {
      const res = await fetchFn(body.url, { redirect: 'manual', signal: AbortSignal.timeout(c.connectionTimeoutMs), headers: { accept: 'application/json, application/yaml, text/yaml, */*' } });
      if (res.status >= 300 && res.status < 400) {
        const to = res.headers.get('location');
        await res.body?.cancel().catch(() => {});
        throw new HttpError(`The address moved${to ? ` to ${new URL(to, body.url).href}` : ''}. Paste that address instead.`, 502);
      }
      if (!res.ok) { await res.body?.cancel().catch(() => {}); throw new HttpError(`The address answered ${res.status}.`, 502); }
      text = await readCapped(res.body, c.connectionSpecBytes, c.connectionTimeoutMs);
    } catch (e) { throw e instanceof HttpError ? e : new HttpError(`Could not read the address: ${e instanceof Error ? e.message : String(e)}`, 502); }
    return { spec: parse(text, c), sourceUrl: body.url };
  }
  const text = typeof body.spec === 'string' ? body.spec : JSON.stringify(body.spec ?? null);
  if (Buffer.byteLength(text) > c.connectionSpecBytes) throw new HttpError('The description is larger than ERZA reads.', 413);
  return { spec: parse(text, c) };
}

function parse(text: string, c: Config): unknown {
  try { return parseSpecText(text, c.connectionSpecAliases); } catch { throw new HttpError('ERZA could not read this description as JSON or YAML.'); }
}

export function connectionRoutes({ connections, config, audit = () => {}, fetchFn, known = () => {}, emit = () => {} }: { connections: Connections; config: Config; audit?: Audit; fetchFn: typeof fetch; known?: (projectId: string) => void; emit?: (event: { name: 'placement-changed'; kind: 'connection'; id: string }) => void }): Hono {
  const app = new Hono();
  const { manager, oauth, calls, store, catalog, placements } = connections;
  const note = (action: string, detail: string, outcome: string) => audit({ actor: 'person', area: 'connections', action, detail, outcome });

  app.get('/api/connections', (c) => c.json({ services: manager.services(), connections: manager.list().map((v) => ({ ...v, projects: placements.projects(v.id) })), redirectUri: oauth.redirectUri, ...(placements.recovered ? { placementsUnread: true } : {}) }));

  app.put('/api/connections/:id/projects', async (c) => {
    const id = c.req.param('id');
    if (!store.get(id)) throw new HttpError('There is no such connection.', 404);
    const { projects } = await readBody(c);
    if (projects !== null && (!Array.isArray(projects) || projects.some((p) => typeof p !== 'string' || !p))) throw new HttpError('projects must be null (every project) or a list of project ids.', 422);
    if (Array.isArray(projects) && projects.length > config.placementProjectsMax) throw new HttpError(`An account may be limited to at most ${config.placementProjectsMax} projects (ACC_PLACEMENT_PROJECTS_MAX).`, 422);
    for (const p of (projects as string[] | null) ?? []) known(p);
    placements.set(id, projects === null ? null : [...new Set(projects as string[])]);
    note('placement changed', id, projects === null ? 'every project' : `${new Set(projects as string[]).size} project(s)`);
    emit({ name: 'placement-changed', kind: 'connection', id });
    return c.json({ projects: placements.projects(id) });
  });

  app.put('/api/connections/apps/:service', async (c) => {
    const def = catalog.get(c.req.param('service'));
    if (!def || def.auth.kind !== 'oauth2') throw new HttpError('This service does not use a registered app.', 404);
    const body = await readBody(c);
    const clientId = str(body.clientId, 'The client id', config.connectionValueChars);
    const clientSecret = typeof body.clientSecret === 'string' && body.clientSecret.trim() ? body.clientSecret.trim().slice(0, config.connectionValueChars) : undefined;
    await store.setApp(def.id, { clientId, ...(clientSecret ? { clientSecret } : {}) });
    note('app saved', def.id, 'saved');
    return c.json({ appSet: true });
  });
  app.delete('/api/connections/apps/:service', (c) => { store.dropApp(c.req.param('service')); note('app removed', c.req.param('service'), 'removed'); return c.json({ appSet: false }); });

  app.post('/api/connections', async (c) => {
    const body = await readBody(c);
    const view = await manager.connectPlain({
      service: str(body.service, 'The service', 40), ...(typeof body.name === 'string' ? { name: body.name } : {}), settings: body.settings,
      ...(body.credentials && typeof body.credentials === 'object' ? { credentials: body.credentials as Record<string, unknown> } : {}), ...(typeof body.signingSecret === 'string' ? { signingSecret: body.signingSecret } : {}), ...(typeof body.verifyToken === 'string' ? { verifyToken: body.verifyToken } : {}),
    });
    note('connected', `${view.service} (${view.id})`, 'connected');
    return c.json({ connection: view }, 201);
  });

  app.post('/api/connections/sign-in', async (c) => {
    const body = await readBody(c);
    const def = catalog.get(str(body.service, 'The service', 40));
    if (!def) throw new HttpError('There is no such service.', 404);
    const url = await oauth.start({
      service: def.id, ...(typeof body.name === 'string' ? { name: body.name.slice(0, config.connectionNameChars) } : {}),
      settings: manager.setSettings(def, body.settings), ...(Array.isArray(body.use) ? { use: body.use.map(String) } : {}),
    });
    note('sign-in started', def.id, 'browser');
    return c.json({ url });
  });

  app.get(CALLBACK_PATH, async (c) => {
    const page = (title: string, text: string, status: 200 | 400 = 200) => c.html(`<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:15px system-ui;background:#08080a;color:#f4f4f6;display:grid;place-items:center;min-height:90vh;margin:0"><main style="max-width:32rem;text-align:center"><h1 style="font-weight:300">${title}</h1><p style="color:#a9a9b5">${text}</p></main>`, status);
    if (c.req.query('error')) return page('Sign-in cancelled', 'The service did not sign ERZA in. You can close this tab and try again from ERZA.', 400);
    const state = c.req.query('state') ?? '';
    const code = c.req.query('code') ?? '';
    if (!state || !code) return page('Sign-in link incomplete', 'This address is missing its sign-in code. Start the sign-in again from ERZA.', 400);
    try {
      const rec = await oauth.finish(state, code);
      note('signed in', `${rec.service} (${rec.id})`, 'connected');
      return page('Connected', 'ERZA is connected. You can close this tab and go back to ERZA.');
    } catch (e) { return page('Sign-in failed', esc(e instanceof HttpError ? e.message : 'The service refused the sign-in code. Start the sign-in again from ERZA.'), 400); }
  });

  app.post('/api/connections/import', async (c) => {
    const { spec, sourceUrl } = await readSpec(config, await readBody(c), fetchFn);
    try { return c.json(fromOpenApi(isPostman(spec) ? postmanToOpenApi(spec as Record<string, unknown>) : spec, sourceUrl ? { sourceUrl } : {})); } catch (e) { if (e instanceof SpecError) throw new HttpError(e.message); throw e; }
  });
  app.post('/api/connections/services', async (c) => {
    const parsed = ServiceSchema.safeParse((await readBody(c)).service);
    if (!parsed.success) throw new HttpError(`The service is not valid: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
    const problems = problemsOf(parsed.data);
    if (problems.length) throw new HttpError(problems.join(' '));
    catalog.saveUser(parsed.data);
    note('service saved', parsed.data.id, 'saved');
    return c.json({ saved: true }, 201);
  });
  app.delete('/api/connections/services/:id', (c) => {
    const id = c.req.param('id');
    if (store.list().some((r) => r.service === id)) throw new HttpError('Disconnect the accounts of this service first.', 409);
    catalog.removeUser(id);
    note('service removed', id, 'removed');
    return c.json({ removed: true });
  });

  app.post('/api/connections/:id/test', async (c) => {
    try { return c.json(await calls.test(c.req.param('id'))); } catch (e) { return c.json({ ok: false, status: null, message: e instanceof Error ? e.message : String(e) }); }
  });
  app.put('/api/connections/:id/signing-secret', async (c) => c.json({ connection: await manager.setSigningSecret(c.req.param('id'), str((await readBody(c)).value, 'The signing secret', config.connectionValueChars)) }));
  app.put('/api/connections/:id/verify-token', async (c) => c.json({ connection: await manager.setVerifyToken(c.req.param('id'), str((await readBody(c)).value, 'The verify token', config.connectionValueChars)) }));
  app.delete('/api/connections/:id', async (c) => {
    await manager.disconnect(c.req.param('id'));
    placements.forgetConnection(c.req.param('id'));
    note('disconnected', c.req.param('id'), 'removed');
    return c.json({ removed: true });
  });

  return app;
}
