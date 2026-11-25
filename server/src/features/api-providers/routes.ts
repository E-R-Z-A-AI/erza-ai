import { Hono } from 'hono';
import { PROVIDER_PROTOCOLS, type LocalServersResponse, type ModelPullResponse, type ProviderDefinition, type ProviderProtocol, type ProvidersResponse, type ProviderView } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { hostOf, isLocal } from '../../shared/place.ts';
import { detectLocal } from './local.ts';
import { ModelPuller } from './pull.ts';
import { validProvider } from './registry.ts';
import type { ApiProviders, ProviderReference } from './service.ts';

const NOT_TESTED = { state: 'not-tested', at: null, detail: 'Typed where it is used; add it here as a provider to test it.' } as const;

export function providerRoutes({ config, providers, references, audit = () => {} }: { config: Config; providers: ApiProviders; references: () => ProviderReference[]; audit?: Audit }): Hono {
  const app = new Hono();
  const { registry, vault, discovery } = providers;
  const puller = new ModelPuller(config, audit);
  puller.done = (id) => discovery.forget(id);
  // Ids, labels, protocols and hosts only: never a key, never what a call carried.
  const note = (action: string, p: ProviderDefinition, outcome: string, extra = '') => audit({ actor: 'person', area: 'providers', action, detail: `${p.id} ${p.label} (${p.protocol} at ${hostOf(p.baseUrl) ?? 'no host'})${extra}`, outcome });
  const found = (id: string) => {
    const p = registry.get(id);
    if (!p) throw new HttpError('No such provider.', 404);
    return p;
  };

  const all = async (): Promise<ProvidersResponse> => {
    const refs = references();
    const listed: ProviderView[] = registry.list().map((p) => ({
      ...p, implicit: null, local: isLocal(p.baseUrl), host: hostOf(p.baseUrl), consentAt: registry.consent(p.id),
      keyState: providers.keyState(p), health: discovery.health(p.id), models: discovery.cached(p.id)?.models ?? [],
      usedBy: refs.filter((r) => r.providerId === p.id).map((r) => r.use),
    }));
    const implicit = new Map<string, ProviderView>();
    for (const r of refs) {
      if (!r.implicit) continue;
      const { origin, protocol, baseUrl, keyEnv } = r.implicit;
      const id = `${origin}:${protocol}:${baseUrl}:${keyEnv}`;
      const held = implicit.get(id);
      if (held) { held.usedBy.push(r.use); continue; }
      implicit.set(id, {
        id, label: origin === 'environment' ? 'From environment' : 'Inline', protocol, baseUrl, key: keyEnv ? { kind: 'env', name: keyEnv } : { kind: 'none' }, notes: '', createdAt: '',
        implicit: origin, local: isLocal(baseUrl), host: hostOf(baseUrl), consentAt: null,
        keyState: keyEnv ? (process.env[keyEnv] ? 'env-set' : 'env-missing') : 'none', health: NOT_TESTED, models: [], usedBy: [r.use],
      });
    }
    return { providers: [...listed, ...implicit.values()], presets: providers.presets, storedKeys: await vault.available() };
  };

  app.get('/api/providers', async (c) => c.json(await all()));

  app.post('/api/providers', async (c) => {
    const p = registry.add(validProvider(await readBody(c), config));
    note('provider added', p, 'added');
    return c.json(await all(), 201);
  });

  app.put('/api/providers/:id', async (c) => {
    const existing = found(c.req.param('id'));
    const raw = await readBody(c);
    // Without a key in the body the key stays as it is; naming another kind drops a stored one.
    const keep = raw.key === undefined;
    const fields = validProvider({ ...raw, key: keep && existing.key.kind !== 'stored' ? existing.key : keep ? null : raw.key }, config);
    const { before, after } = registry.update(existing.id, fields, keep);
    if (!keep && before.key.kind === 'stored') vault.remove(existing.id);
    if (before.baseUrl !== after.baseUrl || before.protocol !== after.protocol) discovery.forget(existing.id);
    note('provider changed', after, 'changed', hostOf(before.baseUrl) !== hostOf(after.baseUrl) ? '; new host, consent asked again' : '');
    return c.json(await all());
  });

  app.delete('/api/providers/:id', async (c) => {
    const p = found(c.req.param('id'));
    const users = references().filter((r) => r.providerId === p.id).map((r) => r.use.label);
    if (users.length) throw new HttpError(`${p.label} is still used by ${users.join(', ')}; choose another provider there first.`, 409);
    if (p.key.kind === 'stored') vault.remove(p.id);
    discovery.forget(p.id);
    note('provider removed', registry.remove(p.id), 'removed');
    return c.json(await all());
  });

  app.put('/api/providers/:id/key', async (c) => {
    const p = found(c.req.param('id'));
    const value = (await readBody(c)).value;
    if (typeof value !== 'string' || !value.trim() || /\s/.test(value.trim())) throw new HttpError('value must be the key itself, on one line.');
    if (value.trim().length > config.providerKeyMaxChars) throw new HttpError(`A key is at most ${config.providerKeyMaxChars} characters.`);
    if (!(await vault.available())) throw new HttpError('Storing a key needs Windows data protection, or ACC_VAULT_PASSPHRASE elsewhere. Use an environment variable instead.', 409);
    await vault.put(p.id, value.trim()).catch((e: Error) => { throw new HttpError(e.message, 500); });
    registry.setKey(p.id, { kind: 'stored' });
    discovery.forget(p.id);
    note('key stored', p, 'stored', p.key.kind === 'stored' ? '; replaced the stored key' : '');
    return c.json(await all());
  });

  app.delete('/api/providers/:id/key', async (c) => {
    const p = found(c.req.param('id'));
    vault.remove(p.id);
    if (p.key.kind === 'stored') registry.setKey(p.id, { kind: 'none' });
    discovery.forget(p.id);
    note('key deleted', p, 'deleted');
    return c.json(await all());
  });

  app.post('/api/providers/:id/consent', async (c) => {
    const p = found(c.req.param('id'));
    if (isLocal(p.baseUrl)) throw new HttpError('This provider runs on this computer; nothing leaves it, so no consent is needed.', 409);
    registry.grant(p.id);
    note('consent given', p, 'consented', `; may send data to ${hostOf(p.baseUrl)}`);
    return c.json(await all());
  });

  app.post('/api/providers/:id/revoke', async (c) => {
    const p = found(c.req.param('id'));
    registry.revoke(p.id);
    note('consent revoked', p, 'revoked');
    return c.json(await all());
  });

  app.post('/api/providers/:id/test', async (c) => {
    const p = found(c.req.param('id'));
    if (!isLocal(p.baseUrl) && !registry.consent(p.id)) throw new HttpError(`Agree to send requests to ${hostOf(p.baseUrl)} first; a test sends your key there.`, 409);
    const result = await providers.models(p.id, true);
    note('tested', p, result.problem ? 'failed' : 'ok', `; ${result.problem ?? `${result.models.length} models listed`}`);
    return c.json(await all());
  });

  app.get('/api/providers/local', async (c) => {
    const asked = (c.req.query('protocols') ?? '').split(',').filter((p): p is ProviderProtocol => (PROVIDER_PROTOCOLS as readonly string[]).includes(p));
    return c.json({ servers: await detectLocal(registry.list(), providers.presets, asked.length ? asked : PROVIDER_PROTOCOLS, config) } satisfies LocalServersResponse);
  });

  app.post('/api/providers/:id/pull', async (c) => {
    const p = found(c.req.param('id'));
    return c.json({ pull: puller.start(p, (await readBody(c)).name) } satisfies ModelPullResponse, 202);
  });

  app.get('/api/providers/:id/pull', (c) => {
    const pull = puller.state();
    return c.json({ pull: pull?.providerId === c.req.param('id') ? pull : null } satisfies ModelPullResponse);
  });

  app.delete('/api/providers/:id/pull', (c) => {
    const pull = puller.state();
    return c.json({ pull: pull?.providerId === c.req.param('id') ? puller.cancel() : null } satisfies ModelPullResponse);
  });

  app.get('/api/providers/:id/models', async (c) => c.json(await providers.models(c.req.param('id'), c.req.query('refresh') === '1')));

  return app;
}
