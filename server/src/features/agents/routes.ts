import path from 'node:path';
import { Hono } from 'hono';
import type { AgentProbeRecord, AgentProbeResponse, AgentProfileDefinition, AgentProfileResponse, AgentProfilesResponse } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { hostOf } from '../../shared/place.ts';
import { MODEL_ID, MODEL_ID_HINT } from '../../shared/text.ts';
import { probeTools } from './probe.ts';
import type { AgentProfiles } from './profiles.ts';
import { validProfile } from './store.ts';

// Names only, as the profile holds them: no environment value is ever recorded.
const describe = (d: AgentProfileDefinition) => `${d.label} (${d.runtime}${d.model ? `, ${d.model}` : ''}${d.providerId ? ` on ${d.providerId}` : ''}${d.baseUrl ? ` at ${d.baseUrl}` : ''}${d.command ? `: ${path.basename(d.command)}` : ''})`;

// usedBy: the persona that runs on a profile, which removing it would leave unable to start.
export function agentRoutes({ config, profiles, audit = () => {}, usedBy = () => null }: { config: Config; profiles: AgentProfiles; audit?: Audit; usedBy?: (id: string) => string | null }): Hono {
  const app = new Hono();
  const note = (action: string, d: AgentProfileDefinition, outcome: string) => audit({ actor: 'person', area: 'agents', action, detail: describe(d), outcome });
  const answer = async (d: AgentProfileDefinition): Promise<AgentProfileResponse> => ({ profile: await profiles.view(d), definition: d });
  const owned = (id: string) => {
    if (profiles.custom.get(id)) return;
    throw profiles.resolve(id) ? new HttpError('A built-in profile cannot be changed; add a profile of your own instead.', 409) : new HttpError('No such agent profile.', 404);
  };

  app.get('/api/agents/profiles', async (c) => c.json({ profiles: await profiles.list(), runtimes: profiles.runtimes() } satisfies AgentProfilesResponse));

  app.get('/api/agents/profiles/:id', async (c) => {
    const id = c.req.param('id');
    const profile = await profiles.get(id);
    if (!profile) throw new HttpError('No such agent profile.', 404);
    return c.json({ profile, definition: profiles.custom.get(id) ?? null } satisfies AgentProfileResponse);
  });

  app.post('/api/agents/probe', async (c) => {
    const raw = await readBody(c);
    const field = (key: string) => (typeof raw[key] === 'string' ? (raw[key] as string).trim() : '');
    const model = field('model');
    if (!model || !MODEL_ID.test(model)) throw new HttpError(MODEL_ID_HINT);
    const target = await profiles.probeTarget(field('providerId'), field('baseUrl'), field('protocol'));
    const result = await probeTools(target, model, config);
    profiles.probes.set(target.baseUrl, model, result);
    audit({ actor: 'person', area: 'agents', action: 'model tool test', detail: `${model} at ${hostOf(target.baseUrl) ?? 'no host'}`, outcome: result.ok ? 'ok' : 'failed' });
    return c.json(result satisfies AgentProbeResponse);
  });

  app.post('/api/agents/profiles/:id/probe', async (c) => {
    const { target, model } = await profiles.probeTargetFor(c.req.param('id'));
    const result = await probeTools(target, model, config);
    const kept = profiles.probes.set(target.baseUrl, model, result);
    audit({ actor: 'person', area: 'agents', action: 'model tool test', detail: `${model} at ${hostOf(target.baseUrl) ?? 'no host'}`, outcome: result.ok ? 'ok' : 'failed' });
    return c.json(kept satisfies AgentProbeRecord);
  });

  app.post('/api/agents/profiles', async (c) => {
    const d = profiles.custom.add(validProfile(await readBody(c), config, profiles.provider));
    note('profile added', d, 'added');
    return c.json(await answer(d), 201);
  });

  app.put('/api/agents/profiles/:id', async (c) => {
    const id = c.req.param('id');
    owned(id);
    const d = profiles.custom.update(id, validProfile(await readBody(c), config, profiles.provider));
    note('profile changed', d, 'changed');
    return c.json(await answer(d));
  });

  app.delete('/api/agents/profiles/:id', (c) => {
    const id = c.req.param('id');
    owned(id);
    const persona = usedBy(id);
    if (persona) throw new HttpError(`The persona ${persona} runs on this agent. Move it to another agent on the Agents page first.`, 409);
    note('profile removed', profiles.custom.remove(id), 'removed');
    return c.json({ ok: true });
  });

  return app;
}
