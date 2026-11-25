import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GraphMapResponse } from '../../contracts/graph-map.ts';
import type { MemoryResponse, PersonalResponse, Project } from '../../contracts/api.ts';
import { makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const write = (root: string, files: Record<string, string>) => { for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); } };

const TASK = '---\nid: T-001\nscope: S-001\ntitle: Refunds reach the bank in a day\nstate: ready\nreads_first: [.agents/specs/01-refunds.md]\n---\n\n## Goal\nThe secret goal paragraph stays out of the graph.\n';

async function world() {
  const home = tempDir('graph-memory');
  write(path.join(home, 'shop'), { 'package.json': '{}', '.agents/specs/01-refunds.md': '# 01 — Refunds\n', '.agents/tasks/S-001/T-001/CONTRACT.md': TASK, '.agents/tasks/done/T-000/CONTRACT.md': TASK.replace('T-001', 'T-000') });
  write(path.join(home, 'blog'), { 'package.json': '{}' });
  write(path.join(home, 'hidden'), { 'package.json': '{}' });
  const app = makeApp({ ACC_GRAPH: '1', ACC_GRAPH_START_DELAY_MS: '0', ACC_GRAPH_MEMORY_TITLE_CHARS: '24' });
  const add = async (name: string) => (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: path.join(home, name) } })).body.project;
  app.services.graph.start();
  const [shop, blog, hidden] = [await add('shop'), await add('blog'), await add('hidden')];
  const personal = (await app.json<PersonalResponse>('/api/personal', { method: 'POST', body: {} })).body.project;
  const remember = async (text: string, projectId?: string) => (await app.json<MemoryResponse>('/api/memory/entries', { method: 'POST', body: { text, kind: 'fact', ...(projectId ? { projectId } : {}) } })).body;
  const settle = async () => { await new Promise((r) => setTimeout(r, 100)); await app.services.graph.idle(); };
  const tool = async (projectId: string, name: string, body: unknown = {}) => (await app.json<{ text: string }>(`/api/projects/${projectId}/tools/${name}`, { method: 'POST', body })).body.text ?? '';
  const close = async () => { app.services.graph.stop(); await app.services.databases.close(); };
  return { app, shop, blog, hidden, personal, remember, settle, tool, close };
}

describe('memory and task nodes in the personal graph (spec 05)', () => {
  it('adds open tasks by title only, linked to their project and the specs they read first', async () => {
    const w = await world();
    try {
      await w.settle();
      const found = await w.tool(w.shop.id, 'graph-find', { query: 'refunds reach', kind: 'task' });
      expect(found).toContain(`task:${w.shop.id}:S-001/T-001 · task · Refunds reach the bank in a day`);
      expect(found).not.toContain('T-000');
      const around = await w.tool(w.shop.id, 'graph-neighbours', { id: `task:${w.shop.id}:S-001/T-001` });
      expect(around).toContain(`in_project -> project:${w.shop.id}`);
      expect(around).toContain(`links -> spec:${w.shop.id}:01-refunds`);
      expect(await w.tool(w.blog.id, 'graph-find', { query: 'refunds reach' })).toContain('No node matches.');
      expect((await w.tool(w.shop.id, 'graph-find', { query: 'secret goal' }))).toContain('No node matches.');
    } finally { await w.close(); }
  }, 120_000);

  it('adds memory as short titles; a project session never sees the personal space\'s entries, and excluded projects stay out', async () => {
    const w = await world();
    try {
      await w.app.json(`/api/memory/projects/${w.hidden.id}/excluded`, { method: 'PUT', body: { excluded: true } });
      await w.remember('Prefers tea over coffee every single morning\nand a long private second line');
      await w.remember('Shop refunds go by bank transfer only', w.shop.id);
      await w.remember('Hidden project keeps its own notes', w.hidden.id);
      await w.settle();

      const personalSees = await w.tool(w.personal.id, 'graph-find', { query: 'prefers tea', kind: 'memory' });
      expect(personalSees).toMatch(/memory:[\w-]+ · memory · Prefers tea over coffee…/);
      expect(personalSees).not.toContain('private second line');
      expect(await w.tool(w.personal.id, 'graph-find', { query: 'shop refunds', kind: 'memory' })).toContain('Shop refunds go by bank…');

      for (const p of [w.shop, w.blog]) {
        expect(await w.tool(p.id, 'graph-find', { query: 'prefers tea' })).toContain('No node matches.');
        expect(await w.tool(p.id, 'graph-neighbours', { id: 'user:owner' })).not.toContain('Prefers tea');
      }
      const personalNode = /(memory:[\w-]+) · memory · Prefers/.exec(personalSees)![1];
      expect((await w.app.json(`/api/projects/${w.shop.id}/tools/graph-neighbours`, { method: 'POST', body: { id: personalNode } })).status).toBe(403);
      expect(await w.tool(w.shop.id, 'graph-find', { query: 'shop refunds', kind: 'memory' })).toContain('Shop refunds go by bank…');
      expect(await w.tool(w.blog.id, 'graph-find', { query: 'shop refunds' })).toContain('No node matches.');
      expect(await w.tool(w.personal.id, 'graph-find', { query: 'hidden project keeps' })).toContain('No node matches.');

      const map = (await w.app.json<GraphMapResponse>(`/api/graph/map/project/${w.shop.id}`)).body;
      expect(map.nodes.filter((n) => n.kind === 'remembered').map((n) => n.label)).toEqual(['Shop refunds go by bank…']);
      expect(map.nodes.filter((n) => n.kind === 'task').map((n) => n.label)).toEqual(['Refunds reach the bank in a day']);

      const entry = (await w.app.json<MemoryResponse>('/api/memory')).body.entries.find((e) => e.text.startsWith('Prefers tea'))!;
      await w.app.json(`/api/memory/entries/${entry.id}`, { method: 'DELETE' });
      await w.settle();
      expect(await w.tool(w.personal.id, 'graph-find', { query: 'prefers tea' })).toContain('No node matches.');

      await w.app.json('/api/memory/paused', { method: 'PUT', body: { paused: true } });
      await w.settle();
      expect(await w.tool(w.personal.id, 'graph-find', { query: 'shop refunds', kind: 'memory' })).toContain('No node matches.');
    } finally { await w.close(); }
  }, 120_000);

  it('writes nothing when the memory it was built from has not changed', async () => {
    const w = await world();
    try {
      await w.remember('A fact for the graph');
      await w.settle();
      expect(await w.app.services.graph.memory()).toBe(false);
      w.app.services.graph.stop();
      await w.remember('Another fact');
      expect(await w.app.services.graph.memory()).toBe(true);
      expect(await w.app.services.graph.memory()).toBe(false);
    } finally { await w.close(); }
  }, 120_000);
});
