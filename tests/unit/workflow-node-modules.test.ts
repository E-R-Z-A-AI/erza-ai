import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { notShippedReason } from '../../server/src/features/workflows/index.ts';
import { ALL_MODULES } from '../../server/src/features/workflows/nodes/index.ts';
import { RUNNER_STEPS } from '../../server/src/features/workflows/nodes/runner.ts';
import { runnerSources } from '../../server/src/features/workflows/standalone/files.ts';
import { shipped } from '../../server/src/features/workflows/standalone/shipped.ts';
import { validateWorkflow } from '../../server/src/features/workflows/validate.ts';

const NODES = path.resolve(import.meta.dirname, '../../server/src/features/workflows/nodes');
const lang = celLanguage(2_000);

const TYPES = [
  'trigger.manual', 'trigger.schedule', 'trigger.webhook', 'trigger.service', 'trigger.workflow_finished', 'trigger.inbox', 'trigger.file', 'trigger.chat',
  'flow.router', 'flow.join', 'flow.loop', 'flow.end', 'flow.wait', 'flow.foreach', 'flow.subworkflow', 'flow.until', 'flow.map', 'flow.wait_event', 'flow.ai_router', 'flow.guard',
  'data.set', 'code.run', 'board.card', 'notify', 'model.call', 'agent.persona', 'agent.loop', 'human.approval', 'tool.mcp', 'service.action', 'http.request',
  'knowledge.search', 'knowledge.answer', 'memory.search', 'memory.write', 'chat.reply', 'chat.reply_wait', 'chat.handoff', 'model.ask_typed',
  'file.extract', 'file.convert', 'file.read', 'file.write', 'data.transform', 'knowledge.ingest',
  'webhook.respond', 'trigger.form', 'form.page', 'agent.dispatch', 'browser.page', 'browser.act',
  'project.files', 'kit.tasks', 'board.cards', 'board.card.create', 'board.ready', 'git.integrate', 'project.accept',
];
const EXPORTABLE = ['trigger.chat', 'chat.reply', 'chat.reply_wait', 'chat.handoff', 'knowledge.answer', 'knowledge.search', 'flow.guard', 'trigger.manual', 'model.call', 'human.approval', 'flow.router', 'flow.join', 'flow.loop', 'flow.end', 'flow.until', 'data.set', 'http.request', 'flow.wait', 'flow.foreach', 'flow.ai_router', 'trigger.webhook', 'flow.wait_event'];

const BEFORE: Record<string, string> = {
  'board.card': 'it moves a card on ERZA\'s board, which a client does not have',
  'agent.loop': 'it calls the MCP connections kept in ERZA and can pause for an approval in the Inbox, and the runner has neither',
  'tool.mcp': 'it calls the MCP connections of this computer, which a client does not have',
  'service.action': 'it calls a connected service with tokens kept in the vault of ERZA, which a client does not have',
  'trigger.service': 'its deliveries and checks belong to the service connections of ERZA',
  'code.run': 'it needs the code sandbox, which the runner does not ship',
  'memory.search': 'it reads ERZA\'s memory, which a client does not have',
  'memory.write': 'it offers a memory to ERZA\'s Inbox, which a client does not have',
  notify: 'it sends through ERZA\'s notification address',
  'flow.subworkflow': 'it needs ERZA\'s stored runs and other workflows',
  'trigger.schedule': 'it is started by ERZA\'s schedules',
  'flow.map': 'it starts other workflows as runs stored in ERZA',
  'trigger.workflow_finished': 'it is started by ERZA when another workflow ends',
  'trigger.inbox': 'it is started by the ERZA Inbox',
  'trigger.file': 'it is started by ERZA watching a project folder',
};

const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const rel = (p: string) => path.relative(path.resolve(NODES, '..'), p).split(path.sep).join('/');
const moduleDirs = () => files(NODES).filter((f) => /^[^/]+\/[^/]+\/spec\.ts$/.test(path.relative(NODES, f).split(path.sep).join('/'))).map(path.dirname);

describe('workflow node modules', () => {
  it('every one of the 56 types is a folder with its four files and appears once in ALL_MODULES', () => {
    expect(ALL_MODULES.map((m) => m.spec.type).sort()).toEqual([...TYPES].sort());
    const dirs = moduleDirs();
    expect(dirs).toHaveLength(TYPES.length);
    for (const type of TYPES) {
      const dir = dirs.find((d) => fs.readFileSync(path.join(d, 'spec.ts'), 'utf8').includes(`type: '${type}'`));
      expect(dir, type).toBeDefined();
      for (const file of ['spec.ts', 'step.ts', 'sample.ts', 'index.ts']) expect(fs.existsSync(path.join(dir!, file)), `${type} ${file}`).toBe(true);
    }
  });

  it('every sample is a definition validateWorkflow accepts', () => {
    for (const m of ALL_MODULES) expect(validateWorkflow(m.sample.definition, lang).issues.filter((i) => i.level === 'error'), m.spec.type).toEqual([]);
  });

  it('RUNNER_STEPS holds exactly the 22 exportable types, and the reasons are as they were', () => {
    expect(Object.keys(RUNNER_STEPS).sort()).toEqual([...EXPORTABLE].sort());
    expect(ALL_MODULES.filter((m) => m.traits.exportable).map((m) => m.spec.type).sort()).toEqual([...EXPORTABLE].sort());
    expect(Object.keys(BEFORE)).toHaveLength(15);
    for (const [type, reason] of Object.entries(BEFORE)) expect(notShippedReason(type), type).toBe(reason);
    for (const type of EXPORTABLE) expect(notShippedReason(type)).toBe('the runner has no step for it');
  });

  it('the runner and the app agree on every type, and the runner reaches no spec, index or contract', () => {
    for (const m of ALL_MODULES) expect(shipped(m.spec.type), m.spec.type).toBe(m.traits.exportable);
    const sources = runnerSources();
    expect(sources.filter((s) => /^nodes\/[^/]+\/[^/]+\/(spec|index|sample)\.ts$/.test(s))).toEqual([]);
    for (const banned of ['nodes/index.ts', 'nodes/export.ts', 'nodes/shared.ts', 'nodes/module.ts', 'registry.ts']) expect(sources).not.toContain(banned);
    expect(sources).toContain('nodes/runner.ts');
  });

  it('no file under nodes/ passes 300 lines', () => {
    for (const f of files(NODES)) expect(fs.readFileSync(f, 'utf8').split('\n').length, rel(f)).toBeLessThanOrEqual(300);
  });
});

describe('adding a node is one line in a family list', () => {
  afterEach(() => { vi.doUnmock('../../server/src/features/workflows/nodes/chat/index.ts'); vi.resetModules(); });

  it('a fixture module registered through a family list reaches the registry, the app executors and validation', async () => {
    const { z } = await import('zod');
    const { defineSpec, through } = await import('../../server/src/features/workflows/nodes/shared.ts');
    const { around, edge } = await import('../../server/src/features/workflows/nodes/sample.ts');
    const fixture = {
      spec: defineSpec({ type: 'fixture.echo', category: 'data', config: z.strictObject({}), ports: () => through, writes: () => [], help: { summary: 'A fixture.', example: 'None.' } }),
      step: { run: () => ({ port: 'next' }), idempotent: true },
      sample: { definition: around([{ id: 'echo', type: 'fixture.echo', config: {} }], [edge('start', 'echo'), edge('echo', 'end')]), input: {}, expect: { status: 'finished' as const } },
      traits: { needs: [], exportable: false as const, reason: 'a fixture' },
    };
    vi.doMock('../../server/src/features/workflows/nodes/chat/index.ts', async (original) => ({ MODULES: [...(await original<{ MODULES: unknown[] }>()).MODULES, fixture] }));
    vi.resetModules();
    const { nodeInfo, nodeSpec } = await import('../../server/src/features/workflows/registry.ts');
    const { APP_EXECUTORS } = await import('../../server/src/features/workflows/engine/executors.ts');
    const { validateWorkflow: validate } = await import('../../server/src/features/workflows/validate.ts');
    const { notShippedReason: reason } = await import('../../server/src/features/workflows/nodes/export.ts');
    expect(nodeSpec('fixture.echo')).toBeDefined();
    expect(nodeInfo().map((n) => n.type)).toContain('fixture.echo');
    expect(APP_EXECUTORS['fixture.echo']).toBe(fixture.step);
    expect(reason('fixture.echo')).toBe('a fixture');
    expect(validate(fixture.sample.definition, lang).issues.filter((i) => i.level === 'error')).toEqual([]);
  });
});
