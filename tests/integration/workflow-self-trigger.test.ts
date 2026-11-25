import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { tempDir } from '../support/fixture.ts';
import { dynamicWorld, edge, flowDef, state, type DynamicWorld } from '../support/dynamic-world.ts';

const worlds: DynamicWorld[] = [];
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const held = (batch = true) => ({ ...flowDef([{ id: 'ask', type: 'human.approval', config: { message: 'Hold' } }], [edge('start', 'ask'), edge('ask', 'end', 'approved'), edge('ask', 'end', 'rejected')], state('n'), { type: 'trigger.file', config: { projectId: 'proj', folder: 'specs', ...(batch ? { batch: true } : {}) } }), settings: { singleRun: true } });

describe('AC-S42: a run started by a change never starts itself again', () => {
  it('changes made while its run is going, or just before it ended, start nothing; a later change starts the next run', async () => {
    const w = await dynamicWorld(undefined, { fileBatchMs: 200 });
    worlds.push(w);
    const root = tempDir('self-trigger');
    mkdirSync(path.join(root, 'specs'), { recursive: true });
    w.files.root = root;
    const write = (n: string) => writeFileSync(path.join(root, 'specs', n), `${n}${Date.now()}`);
    const id = w.publish(held(), 'held');
    w.triggers.start();
    await sleep(300);
    write('a.md');
    const [first] = await w.waitFor(async () => { const r = await w.runsOf(id); return r.length ? r : null; });
    await w.until(first.id, 'waiting');
    write('own-1.md');
    await sleep(500);
    expect(await w.runsOf(id)).toHaveLength(1);
    write('own-2.md');
    await w.service.cancel(first.id, PERSONAL_SCOPE, 'done');
    await sleep(700);
    expect(await w.runsOf(id)).toHaveLength(1);
    write('person.md');
    await w.waitFor(async () => (await w.runsOf(id)).length === 2);
  }, 60_000);

  it('without batch, a change seen while its run was going starts nothing after the run ends', async () => {
    const w = await dynamicWorld(undefined, { fileDebounceMs: 300 });
    worlds.push(w);
    const root = tempDir('self-trigger-single');
    mkdirSync(path.join(root, 'specs'), { recursive: true });
    w.files.root = root;
    const write = (n: string) => writeFileSync(path.join(root, 'specs', n), `${n}${Date.now()}`);
    const id = w.publish(held(false), 'held-single');
    w.triggers.start();
    await sleep(300);
    write('a.md');
    const [first] = await w.waitFor(async () => { const r = await w.runsOf(id); return r.length ? r : null; });
    await w.until(first.id, 'waiting');
    write('own.md');
    await w.service.cancel(first.id, PERSONAL_SCOPE, 'done');
    await sleep(900);
    expect(await w.runsOf(id)).toHaveLength(1);
    write('person.md');
    await w.waitFor(async () => (await w.runsOf(id)).length === 2);
  }, 60_000);
});
