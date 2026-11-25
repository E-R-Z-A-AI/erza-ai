import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { validateWorkflow } from '../../server/src/features/workflows/validate.ts';
import { tempDir } from '../support/fixture.ts';
import { dynamicWorld, edge, flowDef, LANG, set, state, type DynamicWorld } from '../support/dynamic-world.ts';

const worlds: DynamicWorld[] = [];
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const batched = (extra: Record<string, unknown> = {}) => ({ ...flowDef([set('s', 'n', '"ran"')], [edge('start', 's'), edge('s', 'end')], state('n'), { type: 'trigger.file', config: { projectId: 'proj', folder: 'specs', batch: true, ...extra } }), settings: { singleRun: true } });

async function filesWorld(max = 200) {
  const w = await dynamicWorld(undefined, { fileBatchMs: 200, fileBatchMax: max });
  worlds.push(w);
  const root = tempDir('file-batch');
  mkdirSync(path.join(root, 'specs'), { recursive: true });
  w.files.root = root;
  return { w, write: (name: string) => writeFileSync(path.join(root, 'specs', name), name) };
}

describe('AC-41: trigger.file with batch', () => {
  it('starts one run for a burst of changes with every path', async () => {
    const { w, write } = await filesWorld();
    const id = w.publish(batched(), 'batch');
    w.triggers.start();
    await sleep(300);
    for (const n of ['a.md', 'b.md', 'c.md']) { write(n); await sleep(20); }
    const runs = await w.waitFor(async () => { const r = await w.runsOf(id); return r.length ? r : null; });
    await sleep(600);
    expect(await w.runsOf(id)).toHaveLength(1);
    expect(runs[0].input).toMatchObject({ projectId: 'proj', paths: expect.arrayContaining(['specs/a.md', 'specs/b.md', 'specs/c.md']) });
    expect((runs[0].input as { kinds: string[] }).kinds).toHaveLength(3);
  }, 60_000);

  it('holds at most ACC_WORKFLOW_FILE_BATCH_MAX paths in one run', async () => {
    const { w, write } = await filesWorld(2);
    const id = w.publish(batched(), 'capped');
    w.triggers.start();
    await sleep(300);
    for (const n of ['a.md', 'b.md', 'c.md', 'd.md']) write(n);
    const runs = await w.waitFor(async () => { const r = await w.runsOf(id); return r.length ? r : null; });
    expect((runs[0].input as { paths: string[] }).paths).toHaveLength(2);
  }, 60_000);

  it('a file trigger, batched or not, without "One run at a time" is refused at save', () => {
    const def = batched();
    expect(validateWorkflow({ ...def, settings: {} }, LANG).issues.some((i) => i.level === 'error' && i.pointer === '/settings/singleRun')).toBe(true);
    expect(validateWorkflow(def, LANG).issues.filter((i) => i.level === 'error')).toEqual([]);
    const single = batched({ batch: false });
    expect(validateWorkflow({ ...single, settings: {} }, LANG).issues.some((i) => i.level === 'error' && i.pointer === '/settings/singleRun')).toBe(true);
  });
});
