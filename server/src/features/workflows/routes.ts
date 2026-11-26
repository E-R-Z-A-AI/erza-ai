import { Hono, type Context } from 'hono';
import { canvasLayoutSchema } from '../../../../contracts/workflows.ts';
import type { WorkflowDefinition } from '../../../../contracts/workflows.ts';
import type { NodeRegistryResponse, WorkflowClientsResponse, WorkflowPublishResponse, WorkflowResponse, WorkflowsResponse, WorkflowTemplatesResponse, WorkflowVersionsResponse } from '../../../../contracts/workflows.ts';
import type { Audit } from '../../shared/audit.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { LocalIdentity, PERSONAL_SCOPE } from '../access/index.ts';
import { nodeInfo } from './registry.ts';
import type { WorkflowRemoval } from './engine/removal.ts';
import { definitionHash, type WorkflowStore } from './store.ts';
import type { PublishGate } from './tests/gate.ts';
import { manifestRoutes } from './permissions/index.ts';
import { loopTemplateInfo, sdlcTemplateInfo, teamTemplateInfos, template, templateInfo, templates } from './templates.ts';

const inProjectOf = (d: WorkflowDefinition, projectId: string): WorkflowDefinition => ({ ...d, settings: { ...d.settings, projectId } });

export function workflowRoutes({ store, removal, notes, noteChars, gate, audit, placement, teamMembers, projectExists, files = false, browser = false, projectNodes = false }: { store: WorkflowStore; teamMembers: number; removal: WorkflowRemoval; notes: number; noteChars: number; gate: PublishGate; audit: Audit; placement?: (definition: WorkflowDefinition) => string | null; projectExists: (id: string) => boolean; files?: boolean; browser?: boolean; projectNodes?: boolean }): Hono {
  const app = new Hono();
  const layoutSchema = canvasLayoutSchema({ notes, noteChars });
  const who = (c: Context) => { const a = new LocalIdentity().resolve(c); return a ? `${a.kind}:${a.id}` : 'unknown'; };
  const notSystem = async (wid: string) => {
    if ((await store.get(wid)).workflow.scope.kind === 'system') throw new HttpError('ERZA runs this workflow itself, so it cannot be changed. Make a copy and change that.', 403, 'workflow-system');
  };
  app.route('/', manifestRoutes({ store, who }));
  const withIssues = (got: Awaited<ReturnType<WorkflowStore['get']>>): WorkflowResponse => ({ ...got, issues: store.validate(got.draft.definition) });

  app.get('/api/workflow-nodes', (c) => c.json({ nodes: nodeInfo(files, browser, projectNodes) } satisfies NodeRegistryResponse));
  app.get('/api/workflows', async (c) => c.json({ workflows: await store.list(c.req.query('project') || undefined) } satisfies WorkflowsResponse));
  app.post('/api/workflows', async (c) => {
    const body = await readBody(c);
    if (body.projectId !== undefined && (typeof body.projectId !== 'string' || !projectExists(body.projectId))) throw new HttpError('projectId: no such project.', 404);
    const inProject = async (made: Awaited<ReturnType<WorkflowStore['create']>>) => (body.projectId === undefined ? made
      : store.saveDraft(made.workflow.id, made.draft.revision, inProjectOf(made.draft.definition as WorkflowDefinition, body.projectId as string), made.draft.layout));
    if (body.type === undefined || body.type === 'personal') return c.json(withIssues(await inProject(await store.create(body.name, PERSONAL_SCOPE, who(c)))), 201);
    if (body.type !== 'client') throw new HttpError('type: personal or client. ERZA workflows are made by ERZA itself.');
    const client = body.clientId === undefined && body.clientName !== undefined ? await store.createClient(body.clientName) : await store.requireClient(body.clientId);
    return c.json(withIssues(await inProject(await store.create(body.name, { kind: 'client', id: client.id }, who(c)))), 201);
  });
  app.get('/api/workflow-templates', (c) => c.json({ templates: [...templates().map(templateInfo), ...teamTemplateInfos(teamMembers), loopTemplateInfo(), sdlcTemplateInfo()] } satisfies WorkflowTemplatesResponse));
  app.post('/api/workflow-templates/:id/use', async (c) => {
    const t = template(c.req.param('id'));
    if (!t) throw new HttpError('No such template.', 404);
    const { name } = await readBody(c);
    return c.json(withIssues(await store.createFrom(name === undefined ? t.title : name, PERSONAL_SCOPE, who(c), structuredClone(t.definition))), 201);
  });
  app.get('/api/workflow-clients', async (c) => c.json({ clients: await store.clients() } satisfies WorkflowClientsResponse));
  app.get('/api/workflows/:wid', async (c) => c.json(withIssues(await store.get(c.req.param('wid')))));
  app.get('/api/workflows/:wid/removal', async (c) => c.json(await removal.preview(c.req.param('wid'))));
  app.delete('/api/workflows/:wid', async (c) => c.json({ removed: await removal.remove(c.req.param('wid')) }));
  app.put('/api/workflows/:wid/draft', async (c) => {
    await notSystem(c.req.param('wid'));
    const body = await readBody(c);
    const layout = body.layout === undefined ? undefined : layoutSchema.safeParse(body.layout);
    if (layout && !layout.success) throw new HttpError(`layout: ${layout.error.issues.map((i) => `${i.path.join('.') || 'layout'} ${i.message}`).join('; ')}`);
    return c.json(withIssues(await store.saveDraft(c.req.param('wid'), body.revision, body.definition, layout?.data)));
  });
  app.post('/api/workflows/:wid/publish', async (c) => {
    const wid = c.req.param('wid');
    await notSystem(wid);
    const confirmed = (await readBody(c)).confirmTests === true;
    try {
      const { definition } = store.check((await store.get(wid)).draft.definition);
      const unplaced = definition ? placement?.(definition) : null;
      if (unplaced) throw new HttpError(unplaced, 409, 'workflow-connection-placement');
      if (definition) {
        try { await gate.pass(wid, definition); } catch (e) {
          if (!confirmed || !(e instanceof HttpError && e.code === 'workflow-tests-failed')) throw e;
          audit({ actor: 'person', area: 'workflows', action: 'published over failing tests', detail: `${wid}: ${e.message}`, outcome: 'confirmed' });
        }
      }
      const { version, ...rest } = await store.publish(wid, who(c), [], definition ? definitionHash(definition) : undefined);
      const { definition: _d, ...listed } = version;
      return c.json({ version: listed, ...rest } satisfies WorkflowPublishResponse);
    } catch (e) {
      // Refused with the issues themselves, so the builder can point at each one.
      if (e instanceof HttpError && e.code === 'workflow-invalid') return c.json({ error: e.message, code: e.code, issues: (e as HttpError & { issues: unknown }).issues }, 409);
      if (e instanceof HttpError && e.code === 'workflow-tests-failed') return c.json({ error: e.message, code: e.code, failures: (e as HttpError & { failures: unknown }).failures }, 409);
      throw e;
    }
  });
  app.post('/api/workflows/:wid/deactivate', async (c) => {
    await notSystem(c.req.param('wid'));
    return c.json({ workflow: await store.setActive(c.req.param('wid'), false) });
  });
  app.post('/api/workflows/:wid/activate', async (c) => {
    await notSystem(c.req.param('wid'));
    return c.json({ workflow: await store.setActive(c.req.param('wid'), true) });
  });
  app.get('/api/workflows/:wid/versions', async (c) => c.json({ versions: await store.versions(c.req.param('wid')) } satisfies WorkflowVersionsResponse));
  app.get('/api/workflows/:wid/versions/:vid', async (c) => c.json({ version: await store.version(c.req.param('wid'), c.req.param('vid')) }));
  app.post('/api/workflows/:wid/rollback', async (c) => {
    await notSystem(c.req.param('wid'));
    const body = await readBody(c);
    if (typeof body.versionId !== 'string') throw new HttpError('versionId: the version to make current again.');
    try { return c.json({ workflow: await store.rollback(c.req.param('wid'), body.versionId) }); } catch (e) {
      if (e instanceof HttpError && e.code === 'manifest-approval-required') { const { manifest, manifestHash, diff } = e as HttpError & { manifest: unknown; manifestHash: string; diff: unknown }; return c.json({ error: e.message, code: e.code, manifest, manifestHash, diff }, 409); }
      throw e;
    }
  });
  return app;
}
