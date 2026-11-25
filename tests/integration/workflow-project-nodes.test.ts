import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ManifestView } from '../../contracts/permissions.ts';
import type { WorkflowNode } from '../../contracts/workflows.ts';
import type { GateRequest } from '../../server/src/features/workflows/engine/port.ts';
import { ALL_MODULES } from '../../server/src/features/workflows/nodes/index.ts';
import { ManifestGuard } from '../../server/src/features/workflows/permissions/guard.ts';
import { manifestOf } from '../../server/src/features/workflows/permissions/manifest.ts';
import { nodeInfo } from '../../server/src/features/workflows/registry.ts';
import { validateWorkflow } from '../../server/src/features/workflows/validate.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { plainRepo } from '../support/fixture.ts';
import { writeKitTask } from '../support/kit-tasks.ts';
import { projectFlow, projectWorld, type ProjectWorld } from '../support/project-workflow.ts';

const PROJECT_TYPES = ['project.files', 'kit.tasks', 'board.cards', 'board.card.create', 'board.card'];
const SAMPLES: Record<string, WorkflowNode> = {
  'project.files': { id: 'step', type: 'project.files', config: { folder: 'docs', output: 'out' } },
  'kit.tasks': { id: 'step', type: 'kit.tasks', config: { output: 'out' } },
  'board.cards': { id: 'step', type: 'board.cards', config: { output: 'out' } },
  'board.card.create': { id: 'step', type: 'board.card.create', config: { cards: { lang: 'cel', src: '[]' }, output: 'out' } },
  'board.card': { id: 'step', type: 'board.card', config: { card: 'nope', status: 'todo' } },
};
const worlds: ProjectWorld[] = [];
const world = (env: Record<string, string> = {}, folder?: string) => { const w = projectWorld(env, folder); worlds.push(w); return w; };
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });

describe('the project, kit and board steps', () => {
  it('AC-1: project.files lists the run\'s project folder by pattern, leaving out what git ignores and sensitive files', async () => {
    const w = world({ ACC_WORKFLOW_PROJECT_FILES_MAX: '2' }, plainRepo('project-nodes'));
    for (const [rel, text] of [['docs/a.md', '# A'], ['docs/b.md', '# B'], ['docs/c.txt', 'c'], ['docs/.env', 'KEY=1'], ['docs/skip.log', 'l'], ['.gitignore', '*.log\n']]) {
      fs.mkdirSync(path.dirname(path.join(w.root, rel)), { recursive: true }); fs.writeFileSync(path.join(w.root, rel), text);
    }
    const run = await w.run(await w.publish(projectFlow(w.projectId, [{ id: 'list', type: 'project.files', config: { folder: 'docs', pattern: '*.md', output: 'files' } }])));
    expect(run.failure).toBeNull();
    expect(run.values.files).toEqual([
      { path: 'docs/a.md', size: 3, changedAt: expect.any(String), hash: expect.stringMatching(/^[0-9a-f]{64}$/) },
      { path: 'docs/b.md', size: 3, changedAt: expect.any(String), hash: expect.any(String) },
    ]);
    const all = await w.run(await w.publish(projectFlow(w.projectId, [{ id: 'list', type: 'project.files', config: { folder: 'docs', output: 'files' } }])));
    expect(all.status).toBe('failed');
    expect(all.failure).toContain('The folder has 3 files, more than 2');
  });

  it('AC-2: kit.tasks returns ref, state, writes, needs and accept, filtered by state and scope; a project with no kit has none', async () => {
    const w = world();
    const none = await w.run(await w.publish(projectFlow(w.projectId, [{ id: 'tasks', type: 'kit.tasks', config: { output: 'tasks' } }])));
    expect(none.values.tasks).toEqual([]);
    writeKitTask(w.root, { id: 'T-001', state: 'ready', title: 'Parse', writes: ['src/parse.ts'], needs: ['S-001/T-002'], accept: ['parses'] });
    writeKitTask(w.root, { id: 'T-002', state: 'review' });
    writeKitTask(w.root, { scope: 'S-002', id: 'T-001', state: 'ready' });
    const id = await w.publish(projectFlow(w.projectId, [{ id: 'tasks', type: 'kit.tasks', config: { states: ['ready'], scope: 'S-001', output: 'tasks' } }]));
    const run = await w.run(id);
    expect(run.values.tasks).toEqual([{ ref: 'S-001/T-001', title: 'Parse', state: 'ready', owner: 'dana', writes: ['src/parse.ts'], needs: ['S-001/T-002'], accept: ['parses'], goal: 'x', reason: null }]);
  });

  it('AC-3: board.cards filters by status, label, parent and blocked, and returns only the run\'s project', async () => {
    const w = world();
    const epic = await w.add('Epic', { kind: 'epic' });
    const api = await w.add('API card', { labels: ['api'], parentId: epic.id });
    const ui = await w.add('UI card', { status: 'backlog', blockedBy: [api.id] });
    const other = world();
    await other.add('Elsewhere', { labels: ['api'] });
    const read = async (config: Record<string, unknown>) => (await w.run(await w.publish(projectFlow(w.projectId, [{ id: 'cards', type: 'board.cards', config: { ...config, output: 'cards' } }])))).values.cards as { id: string; title: string; label: string }[];
    expect((await read({})).map((c) => c.title)).toEqual(['Epic', 'API card', 'UI card']);
    expect((await read({ label: 'api' })).map((c) => c.id)).toEqual([api.id]);
    expect((await read({ status: ['backlog'] })).map((c) => c.id)).toEqual([ui.id]);
    expect((await read({ parent: epic.id })).map((c) => c.id)).toEqual([api.id]);
    expect((await read({ blocked: true })).map((c) => c.id)).toEqual([ui.id]);
    expect((await read({ limit: 1 })).map((c) => c.id)).toEqual([epic.id]);
    expect((await read({ label: 'api' }))[0]).toMatchObject({ number: api.number, label: expect.stringMatching(new RegExp(`-${api.number}$`)), status: 'todo', kind: 'card', task: null, spec: null, blockedBy: [] });
  });

  it('AC-6: each step declares its traits, is in the manifest with erza-store, and a step without the need is refused the kind', async () => {
    const lang = celLanguage(2_000);
    for (const type of PROJECT_TYPES) {
      const m = ALL_MODULES.find((x) => x.spec.type === type)!;
      expect(m.traits, type).toMatchObject({ needs: ['erza-store'], project: true, exportable: false });
      expect(m.spec.category, type).toBe('project');
      const def = projectFlow('p1', [SAMPLES[type]]);
      expect(validateWorkflow(def, lang).issues.filter((i) => i.level === 'error'), type).toEqual([]);
      expect((await manifestOf(def)).nodes.step, type).toMatchObject({ type, needs: ['erza-store'] });
    }
    const def = projectFlow('p1', [{ id: 'step', type: 'data.set', config: { sets: [{ key: 'k', value: { lang: 'cel', src: '1' } }] } }]);
    const view: ManifestView = { manifest: await manifestOf(def), hash: 'h', approval: { versionId: 'v', hash: 'h', approvedBy: 'x', approvedAt: 'n', widened: [], threeWayOff: false } };
    const guard = new ManifestGuard({ runOf: async () => ({ workflowId: 'w', versionId: 'v' }), view: async () => view, timeoutMs: 200 });
    expect(await guard.step({ kind: 'project', runId: 'r', nodeId: 'step', scope: { kind: 'personal', id: 'me' } as GateRequest['scope'], projectId: 'p1' })).toMatch(/was not approved to use what ERZA stores/);
  });

  it('AC-6: each step is flagged at save and fails at run without a project', async () => {
    const lang = celLanguage(2_000);
    const w = world();
    for (const type of PROJECT_TYPES) {
      const def = projectFlow(undefined, [SAMPLES[type]]);
      expect(validateWorkflow(def, lang).issues, type).toEqual([expect.objectContaining({ level: 'warning', nodeId: 'step', message: expect.stringContaining('This step runs in a project.') })]);
      const run = await w.run(await w.publish(def));
      expect(run.status, type).toBe('failed');
      expect(run.failure, type).toContain('This step runs in a project.');
    }
  });

  it('AC-6: hidden from the palette and refused at run while ACC_WORKFLOW_PROJECT_NODES is off', async () => {
    expect(nodeInfo(true, true, false).filter((n) => PROJECT_TYPES.includes(n.type))).toEqual([]);
    expect(nodeInfo(true, true, true).filter((n) => PROJECT_TYPES.includes(n.type)).map((n) => n.type).sort()).toEqual([...PROJECT_TYPES].sort());
    const off = world({ ACC_WORKFLOW_PROJECT_NODES: '0' });
    const palette = (await off.app.json<{ nodes: { type: string }[] }>('/api/workflow-nodes')).body.nodes.map((n) => n.type);
    expect(palette.filter((t) => PROJECT_TYPES.includes(t))).toEqual([]);
    for (const type of PROJECT_TYPES) {
      const run = await off.run(await off.publish(projectFlow(off.projectId, [SAMPLES[type]])));
      expect(run.status, type).toBe('failed');
      expect(run.failure, type).toContain('switched off');
    }
  });
});
