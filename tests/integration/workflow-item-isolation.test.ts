import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { localOwner, PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { Isolation } from '../../server/src/features/isolation/index.ts';
import { itemCopy } from '../../server/src/features/workflows/engine/item-copy.ts';
import { sessionStep } from '../../server/src/features/workflows/engine/session-step.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { isolatedEnv } from '../support/app.ts';
import { cel, dynamicWorld, edge, flowDef, type DynamicWorld } from '../support/dynamic-world.ts';
import { git, plainRepo, tempDir } from '../support/fixture.ts';

const worlds: DynamicWorld[] = [];
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });

const out = { a: { schema: { type: 'string' }, reducer: 'last' as const }, b: { schema: { type: 'string' }, reducer: 'last' as const } };
const kidDef = flowDef([
  { id: 'a', type: 'agent.persona', config: { personaId: 'builder', prompt: 'write it', output: 'a' } },
  { id: 'b', type: 'agent.persona', config: { personaId: 'builder', prompt: 'check it', output: 'b' } },
], [edge('start', 'a'), edge('a', 'b'), edge('b', 'end')], out);
const mapDef = (kid: string, concurrency: number) => flowDef(
  [{ id: 'fan', type: 'flow.map', config: { items: cel('["one", "two"]'), workflowId: kid, output: 'results', errors: 'failed', concurrency, onItemError: 'collect-errors' } }],
  [edge('start', 'fan'), edge('fan', 'end')], { results: { schema: { type: 'array' }, reducer: 'last' }, failed: { schema: { type: 'array' }, reducer: 'last' } },
);

async function itemWorld() {
  const w = await dynamicWorld();
  worlds.push(w);
  const repo = plainRepo('item-copy');
  const config = loadConfig(isolatedEnv(tempDir('item-copy-data')));
  const isolation = new Isolation(config, new Store(config.dataDir));
  const starts: { runId: string; nodeId: string; id?: string; cwd?: string }[] = [];
  const done = (n: number) => ({ id: `s${n}`, status: 'completed', turn: 1, events: [{ kind: 'text', turn: 1, text: 'done' }] });
  w.bindings.runtime = sessionStep({
    labelChars: 120, pollMs: 1,
    spend: { budget: async () => ({ limitUsd: 10, spentUsd: 0 }), attended: { minutes: null, turns: null, budgetUsd: null }, unattended: { minutes: 30, turns: 50, budgetUsd: 5 } },
    sessions: {
      create: ((_p: unknown, _r: unknown, prompt: string, _m: unknown, more: { id?: string; cwd?: string }) => {
        if (more.cwd && prompt.includes('write it')) fs.writeFileSync(path.join(more.cwd, `${starts.length}.txt`), 'x');
        starts.push({ runId: '', nodeId: prompt.includes('write it') ? 'a' : 'b', ...(more.id ? { id: more.id } : {}), ...(more.cwd ? { cwd: more.cwd } : {}) });
        return done(starts.length);
      }) as never,
      get: ((id: string) => done(Number(id.slice(1)))) as never, cancel: () => true as never,
    },
    projects: { get: () => ({ id: 'proj', name: 'proj', path: repo }) as never },
    personas: { open: async (id) => ({ session: { id, name: id, denies: [] }, text: 't', profileId: 'claude' }) },
    copy: itemCopy({ runs: w.runs, isolation, prefix: config.boardBranchPrefix, segment: config.workflowRunBranchSegment, audit: () => {} }),
  });
  const run = async (concurrency: number, nested = false) => {
    const inner = w.publish(kidDef, `kid-${concurrency}`);
    const kid = nested ? w.publish(flowDef([{ id: 'sub', type: 'flow.subworkflow', config: { workflowId: inner, output: 'sub' } }], [edge('start', 'sub'), edge('sub', 'end')], { sub: { schema: {}, reducer: 'last' as const } }), `outer-${concurrency}`) : inner;
    const id = await w.service.start({ workflowId: w.publish(mapDef(kid, concurrency)), input: {}, scope: PERSONAL_SCOPE, actor: localOwner(), projectId: 'proj', trigger: { kind: 'manual', id: null } });
    return { id, state: await w.until(id, 'finished') };
  };
  return { w, repo, config, isolation, starts, run };
}

describe('items that write work in copies of their own', () => {
  it('AC-22: two items of one wave work in two copies on two branches; the project folder is unchanged; an item\'s steps share its copy', async () => {
    const { w, repo, config, isolation, starts, run } = await itemWorld();
    const before = git(repo, 'rev-parse', 'HEAD');
    const { id, state } = await run(2);
    expect(state.values.failed).toEqual([]);
    expect(starts).toHaveLength(4);
    const firsts = starts.filter((s) => s.nodeId === 'a');
    const seconds = starts.filter((s) => s.nodeId === 'b');
    expect(new Set(firsts.map((s) => s.cwd)).size).toBe(2);
    expect(firsts.every((s) => s.id)).toBe(true);
    expect(seconds.every((s) => !s.id && firsts.some((f) => f.cwd === s.cwd))).toBe(true);

    const kids = (await w.runs.childrenOf(id)).map((c) => c.id);
    const copies = isolation.ofRuns(kids);
    expect(copies).toHaveLength(2);
    const runBranch = `${config.boardBranchPrefix}/${config.workflowRunBranchSegment}-${id.slice(0, 8)}`;
    expect(copies.map((c) => c.branch).sort()).toEqual(kids.map((k) => `${runBranch}-${k.slice(0, 8)}`).sort());
    expect(git(repo, 'branch', '--list', runBranch).trim()).not.toBe('');
    expect(git(repo, 'status', '--porcelain')).toBe('');
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(before);
    expect(fs.readdirSync(repo).filter((f) => f.endsWith('.txt'))).toEqual([]);
  });

  it('a sub-workflow inside an item works in the copy and branch of its item', async () => {
    const { w, repo, config, isolation, starts, run } = await itemWorld();
    const { id, state } = await run(2, true);
    expect(state.values.failed).toEqual([]);
    expect(starts).toHaveLength(4);
    expect(new Set(starts.map((s) => s.cwd)).size).toBe(2);
    expect(starts.every((s) => s.cwd)).toBe(true);
    const kids = (await w.runs.childrenOf(id)).map((c) => c.id);
    const runBranch = `${config.boardBranchPrefix}/${config.workflowRunBranchSegment}-${id.slice(0, 8)}`;
    expect(isolation.ofRuns(kids).map((c) => c.branch).sort()).toEqual(kids.map((k) => `${runBranch}-${k.slice(0, 8)}`).sort());
    expect(fs.readdirSync(repo).filter((f) => f.endsWith('.txt'))).toEqual([]);
  });

  it('a run started on a card works in one copy on its own run branch, never in the project folder', async () => {
    const { w, repo, config, isolation, starts } = await itemWorld();
    w.bindings.project = { admit: async () => {} } as never;
    const before = git(repo, 'rev-parse', 'HEAD');
    const id = await w.service.start({ workflowId: w.publish(kidDef, 'on-card'), input: {}, scope: PERSONAL_SCOPE, actor: localOwner(), projectId: 'proj', trigger: { kind: 'manual', id: null }, item: { index: 0, label: null, parallel: false, cardId: 'card-1' } });
    await w.until(id, 'finished');
    expect(starts).toHaveLength(2);
    expect(starts[0].id).toBeTruthy();
    expect(starts[1].id).toBeUndefined();
    expect(starts[1].cwd).toBe(starts[0].cwd);
    const runBranch = `${config.boardBranchPrefix}/${config.workflowRunBranchSegment}-${id.slice(0, 8)}`;
    expect(isolation.ofRuns([id]).map((c) => c.branch)).toEqual([runBranch]);
    expect(git(repo, 'status', '--porcelain')).toBe('');
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(before);
    expect(fs.readdirSync(repo).filter((f) => f.endsWith('.txt'))).toEqual([]);
  });
});
