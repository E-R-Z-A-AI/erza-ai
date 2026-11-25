import { Hono } from 'hono';
import { MODEL_CATEGORIES, type ModelCategory, type ModelCategoryView, type ModelsResponse } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { adaptersFor } from './adapters/index.ts';
import { SUBSCRIPTION_LABEL } from './adapters/cli.ts';
import { protocolsFor } from './settings.ts';
import { CATEGORIES } from './categories.ts';
import { loadCatalog, type DiscoveredModel } from './catalog.ts';
import { saveCatalogEntry } from './catalog-edit.ts';
import { familyOf, fits, loadFamilies } from './families.ts';
import type { ModelServices } from './services.ts';
import { setupRoutes } from './setup/routes.ts';

function categoryOf(raw: string): ModelCategory {
  if (!(MODEL_CATEGORIES as readonly string[]).includes(raw)) throw new HttpError(`No model category '${raw}'. Known: ${MODEL_CATEGORIES.join(', ')}.`, 404);
  return raw as ModelCategory;
}

export function modelRoutes({ config, models, audit = () => {}, discovered = () => [] }: { config: Config; models: ModelServices; audit?: Audit; discovered?: () => DiscoveredModel[] }): Hono {
  const app = new Hono();
  const families = loadFamilies(config);
  app.route('/', setupRoutes({ config, models, families }));
  const avoid = (category: ModelCategory): string[] => [...new Set(models.providers.registry.list().flatMap((p) => models.providers.discovery.cached(p.id)?.models ?? []))].filter((id) => !fits(familyOf(families, id), category));
  // Settings and host only: no key, and never what a call carried.
  const note = (action: string, category: ModelCategory, detail: string, outcome: string) => audit({ actor: 'person', area: 'models', action, detail: `${category}: ${detail}`, outcome });

  const view = (category: ModelCategory): ModelCategoryView => {
    const { settings, cloud, host, consent, keyPresent, problem } = models.status(category);
    return {
      category, adapters: adaptersFor(category).filter((a) => a !== 'subscription' || settings.adapter === a), protocols: protocolsFor(category), settings, saved: models.settings.overridden(category),
      cloud, host, sends: CATEGORIES[category].sends, consent, keyPresent,
      ready: problem === null, problem, health: models.meter.health(category), usage: models.meter.usageOf(category), avoid: avoid(category),
      subscriptions: adaptersFor(category).includes('subscription') ? models.subscriptions().map((runtime) => ({ runtime, label: SUBSCRIPTION_LABEL[runtime] })) : [],
    };
  };
  const all = (): ModelsResponse => ({
    categories: MODEL_CATEGORIES.map(view),
    limits: { maxFileBytes: config.modelMaxFileBytes, timeoutMs: config.modelTimeoutMs, maxConcurrent: config.modelMaxConcurrent, callsPerDay: config.modelCallsPerDay },
  });

  app.get('/api/models', (c) => c.json(all()));

  app.get('/api/models/catalog', (c) => c.json(loadCatalog(config, discovered())));

  app.put('/api/models/catalog/:provider/:id', async (c) => {
    const entry = saveCatalogEntry(config, c.req.param('provider'), c.req.param('id'), await readBody(c), discovered());
    audit({ actor: 'person', area: 'models', action: 'catalog entry changed', detail: `${entry.provider}/${entry.id}: tier ${entry.tier ?? 'unrated'}`, outcome: 'saved' });
    return c.json({ entry });
  });

  app.put('/api/models/:category', async (c) => {
    const category = categoryOf(c.req.param('category'));
    const fields = models.settings.save(category, await readBody(c));
    const s = models.settings.effective(category);
    note('settings saved', category, `${fields.join(', ')}; ${s.adapter ?? 'no adapter'} at ${models.status(category).host ?? 'no url'}`, 'saved');
    if (category === 'chat') void models.prewarm().catch(() => {});
    return c.json(all());
  });

  app.post('/api/models/:category/test', async (c) => {
    const category = categoryOf(c.req.param('category'));
    const health = await models.test(category);
    note('tested', category, health.detail, health.state);
    return c.json(all());
  });

  app.post('/api/models/:category/consent', (c) => {
    const category = categoryOf(c.req.param('category'));
    const { cloud, host } = models.status(category);
    if (!cloud || !host) throw new HttpError('This service runs on this computer; nothing leaves it, so no consent is needed.', 409);
    models.settings.grant(category, host);
    note('consent given', category, `may send data to ${host}`, 'consented');
    return c.json(all());
  });

  app.post('/api/models/:category/revoke', (c) => {
    const category = categoryOf(c.req.param('category'));
    models.settings.revoke(category);
    note('consent revoked', category, models.status(category).host ?? 'no url', 'revoked');
    return c.json(all());
  });

  return app;
}
