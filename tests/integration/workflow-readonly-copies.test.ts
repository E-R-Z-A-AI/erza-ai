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
import { dynamicWorld, edge, flowDef, type DynamicWorld } from '../support/dynamic-world.ts';
import { plainRepo, tempDir } from '../support/fixture.ts';

const write = (file: string, text: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

const worlds: DynamicWorld[] = [];
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });

const out = { a: { schema: { type: 'string' }, reducer: 'last' as const }, b: { schema: { type: 'string' }, reducer: 'last' as const } };
const steps = [
  { id: 'a', type: 'agent.persona', config: { personaId: 'builder', prompt: 'write it', output: 'a' } },
  { id: 'b', type: 'agent.persona', config: { personaId: 'reviewer', prompt: 'check it', output: 'b' } },
];
const flow = flowDef(steps, [edge('start', 'a'), edge('a', 'b'), edge('b', 'end')], out);
const alone = flowDef([steps[1]], [edge('start', 'b'), edge('b', 'end')], out);

interface Seen { cwd?: string; id?: string; throwaway?: boolean; files: string[] }

async function world(copyOnly: boolean) {
  const w = await dynamicWorld();
  worlds.push(w);
  const repo = plainRepo('readonly-copy');
  const config = loadConfig(isolatedEnv(tempDir('readonly-copy-data')));
  const isolation = new Isolation(config, new Store(config.dataDir));
  w.bindings.project = { admit: async () => {} } as never;
  const seen: Record<'a' | 'b', Seen[]> = { a: [], b: [] };
  const done = (n: number) => ({ id: `s${n}`, status: 'completed', turn: 1, events: [{ kind: 'text', turn: 1, text: 'done' }] });
  let n = 0;
  w.bindings.runtime = sessionStep({
    labelChars: 120, pollMs: 1,
    spend: { budget: async () => ({ limitUsd: 10, spentUsd: 0 }), attended: { minutes: null, turns: null, budgetUsd: null }, unattended: { minutes: 30, turns: 50, budgetUsd: 5 } },
    sessions: {
      create: ((_p: unknown, _r: unknown, prompt: string, _m: unknown, more: { id?: string; cwd?: string; throwaway?: boolean }) => {
        const who = prompt.includes('write it') ? 'a' : 'b';
        const cwd = more.cwd ?? repo;
        seen[who].push({ ...(more.cwd ? { cwd: more.cwd } : {}), ...(more.id ? { id: more.id } : {}), ...(more.throwaway ? { throwaway: true } : {}), files: fs.readdirSync(cwd) });
        write(path.join(cwd, who === 'a' ? 'built.txt' : 'scribble.txt'), 'x');
        return done(++n);
      }) as never,
      get: ((id: string) => done(Number(id.slice(1)))) as never, cancel: () => true as never,
    },
    projects: { get: () => ({ id: 'proj', name: 'proj', path: repo }) as never },
    personas: { open: async (id) => ({ session: { id, name: id, denies: id === 'reviewer' ? ['write'] : [] }, text: 't', profileId: id === 'reviewer' && copyOnly ? 'agy' : 'claude' }) },
    copy: itemCopy({ runs: w.runs, isolation, prefix: config.boardBranchPrefix, segment: config.workflowRunBranchSegment, audit: () => {} }),
    runCopy: ({ project, runId, discard }) => isolation.runCopy(project, `${config.boardBranchPrefix}/${config.workflowRunBranchSegment}-${runId.slice(0, 8)}`, discard),
    throwaway: async ({ project, runId, item }) => isolation.throwaway(project, item ? (await w.runs.get(runId))?.item?.rootRunId ?? runId : undefined),
    copyOnly: (profileId) => profileId === 'agy',
  });
  const start = async (def: typeof flow, item?: { index: number; label: null; parallel: boolean; cardId?: string }) => {
    const id = await w.service.start({ workflowId: w.publish(def, `d${n}-${Math.random()}`), input: {}, scope: PERSONAL_SCOPE, actor: localOwner(), projectId: 'proj', trigger: { kind: 'manual', id: null }, ...(item ? { item } : {}) });
    await w.until(id, 'finished');
    return id;
  };
  return { repo, config, isolation, seen, start };
}

const onCard = { index: 0, label: null, parallel: false, cardId: 'card-1' };
const strays = (dir: string) => fs.readdirSync(dir).filter((f) => f.endsWith('.txt'));

describe('a read-only step sees the copy its item works in', () => {
  it('on an agent that asks, the reviewer runs in the builder\'s own copy and sees what the builder wrote', async () => {
    const { repo, seen, start } = await world(false);
    await start(flow, onCard);
    expect(seen.b[0].cwd).toBe(seen.a[0].cwd);
    expect(seen.b[0].cwd).not.toBe(repo);
    expect(seen.b[0].files).toContain('built.txt');
    expect(seen.b[0].throwaway).toBeUndefined();
    expect(strays(repo)).toEqual([]);
  });

  it('on an agent that cannot be kept from writing, the reviewer works in a throwaway copy of the item\'s copy: it sees the builder\'s files, and its own writes are discarded', async () => {
    const { repo, seen, start, isolation } = await world(true);
    const id = await start(flow, onCard);
    const copy = isolation.ofRuns([id])[0];
    expect(seen.b[0].throwaway).toBe(true);
    expect(seen.b[0].cwd).not.toBe(seen.a[0].cwd);
    expect(seen.b[0].cwd).not.toBe(repo);
    expect(seen.b[0].files).toContain('built.txt');
    expect(fs.existsSync(seen.b[0].cwd!)).toBe(false);
    expect(strays(copy.path)).toEqual(['built.txt']);
    expect(strays(repo)).toEqual([]);
  });

  it('outside any item, the same agent works in a throwaway copy of the project, with its uncommitted files, and the project stays as it was', async () => {
    const { repo, seen, start } = await world(true);
    write(path.join(repo, 'draft.txt'), 'uncommitted');
    await start(alone);
    expect(seen.b[0].throwaway).toBe(true);
    expect(seen.b[0].cwd).not.toBe(repo);
    expect(seen.b[0].files).toContain('draft.txt');
    expect(fs.existsSync(seen.b[0].cwd!)).toBe(false);
    expect(strays(repo)).toEqual(['draft.txt']);
  });

  it('an agent that asks is not moved to a copy outside an item', async () => {
    const { repo, seen, start } = await world(false);
    await start(alone);
    expect(seen.b[0].cwd).toBeUndefined();
    expect(seen.b[0].throwaway).toBeUndefined();
    expect(strays(repo)).toEqual(['scribble.txt']);
  });
});
