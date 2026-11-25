import { expect, type Page } from '@playwright/test';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import { signedIn } from './token.ts';

export const text = { type: 'string' };

export const call = async (page: Page, method: 'get' | 'post' | 'put' | 'patch', url: string, data?: unknown) => {
  const r = await page.request[method](url, { headers: signedIn(), ...(data === undefined ? {} : { data }) });
  return r.json();
};

export async function publishApproved(page: Page, id: string) {
  const r = await call(page, 'post', `/api/workflows/${id}/publish`);
  if (r.approval === 'required') await call(page, 'post', `/api/workflows/${id}/versions/${r.version.id}/approve`, { manifestHash: r.manifestHash });
  return r;
}

export async function seed(page: Page, name: string, def: WorkflowDefinition, publish = false, create: Record<string, unknown> = {}): Promise<string> {
  const made = await call(page, 'post', '/api/workflows', { name, ...create });
  const id: string = made.workflow.id;
  await call(page, 'put', `/api/workflows/${id}/draft`, { revision: made.draft.revision, definition: def, layout: { nodes: {} } });
  if (publish) await publishApproved(page, id);
  return id;
}

export const set = (id: string, key: string, src: string) => ({ id, type: 'data.set', config: { key, value: { lang: 'cel', src } } });
export const chain = (nodes: ReturnType<typeof set>[]): WorkflowDefinition => {
  const ids = ['start', ...nodes.map((n) => n.id), 'end'];
  return {
    schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} },
    state: Object.fromEntries(nodes.map((n) => [n.config.key, { schema: text, reducer: 'last' as const }])), entry: 'start',
    nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, ...nodes, { id: 'end', type: 'flow.end', config: {} }],
    edges: ids.slice(1).map((to, i) => ({ from: ids[i], fromPort: 'next', to, toPort: 'in' })),
  };
};

export const open = async (page: Page, id: string, node = '') => { await page.goto(`/#/workflows/x/${id}${node ? `/${node}` : ''}`); await expect(page.getByRole('heading', { level: 1 })).toBeVisible(); };
export const saved = (page: Page) => expect(page.getByRole('status').filter({ hasText: /^Saved$/ })).toBeVisible();
export const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
export const node = (page: Page, id: string) => page.locator(`[data-node="${id}"]`);
export const inspector = (page: Page) => page.getByRole('region', { name: 'Step details' });
export const palette = (page: Page) => page.getByRole('complementary', { name: 'Steps' });
export const openSteps = async (page: Page) => { if (!(await palette(page).isVisible())) await page.getByRole('button', { name: 'Add a step', exact: true }).click(); await expect(palette(page)).toBeVisible(); };
// A built-in step: a service action can carry the same name, so only entries with data-step count.
export const addStep = async (page: Page, name: string) => { await openSteps(page); await palette(page).locator('button[data-step]').filter({ has: page.getByText(name, { exact: true }) }).last().click(); };

