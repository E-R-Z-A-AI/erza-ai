import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';

const calls: { url: string; method: string }[] = [];
let published: string | null = null;
let publishedDef: WorkflowDefinition;
let approval = 'none';
const def = (projectId?: string): WorkflowDefinition => ({ schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state: {}, entry: 's', nodes: [], edges: [], ...(projectId ? { settings: { projectId } } : {}) });

vi.mock('../../web/src/shared/api.ts', () => ({
  api: async (url: string, opts?: { method?: string }) => {
    calls.push({ url, method: opts?.method ?? 'GET' });
    if (url.endsWith('/publish')) return { approval };
    if (url.includes('/versions/')) return { version: { definition: publishedDef } };
    if (url.endsWith('/draft')) return {};
    return { workflow: { publishedVersionId: published }, draft: { revision: 3, definition: def(), layout: { nodes: {} } } };
  },
}));
const { bindProject, withProject } = await import('../../web/src/features/workflows/project-link/bindProject.ts');

describe('withProject', () => {
  it('sets and clears the project without leaving empty settings', () => {
    expect(withProject(def(), 'p1').settings).toEqual({ projectId: 'p1' });
    expect(withProject(def('p1'), undefined).settings).toBeUndefined();
  });
});

describe('bindProject', () => {
  beforeEach(() => { calls.length = 0; published = null; approval = 'none'; publishedDef = def(); });
  it('only saves the draft of a workflow never published', async () => {
    expect(await bindProject('w1', 'p1')).toBe('unpublished');
    expect(calls.some((c) => c.url.endsWith('/publish'))).toBe(false);
  });
  it('publishes when the project is the only difference', async () => {
    published = 'v1';
    expect(await bindProject('w1', 'p1')).toBe('live');
    expect(calls.at(-1)).toEqual({ url: '/api/workflows/w1/publish', method: 'POST' });
  });
  it('reports an approval the person must give', async () => {
    published = 'v1'; approval = 'required';
    expect(await bindProject('w1', 'p1')).toBe('approval');
  });
  it('leaves other unpublished changes to the editor', async () => {
    published = 'v1'; publishedDef = { ...def(), entry: 'other' };
    expect(await bindProject('w1', 'p1')).toBe('draft');
    expect(calls.some((c) => c.url.endsWith('/publish'))).toBe(false);
  });
});
