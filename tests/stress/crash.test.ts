import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { TOP } from '../../scripts/stress/crash-flows.ts';
import { dynamicWorld } from '../support/dynamic-world.ts';
import { tempDir } from '../support/fixture.ts';
import { record, scale } from './kit.ts';

const WORKER = path.resolve(import.meta.dirname, '../../scripts/stress/crash-worker.ts');
const PER_FLOW = 12;

function drive(dataDir: string, killAfterMs: number | null): Promise<'done' | 'killed'> {
  const out = fs.openSync(path.join(dataDir, 'worker.log'), 'a');
  const child = spawn(process.execPath, [WORKER, dataDir, String(PER_FLOW)], { stdio: ['ignore', out, out], windowsHide: true });
  const kill = () => { try { if (process.platform === 'win32') execFileSync('taskkill', ['/F', '/T', '/PID', String(child.pid)], { stdio: 'ignore' }); else child.kill('SIGKILL'); } catch { /* already gone */ } };
  return new Promise((resolve, reject) => {
    let killed = false;
    const watch = setInterval(() => {}, 1_000);
    if (killAfterMs !== null) setTimeout(() => { killed = true; kill(); }, killAfterMs);
    const limit = setTimeout(() => { kill(); reject(new Error(`a worker did not finish in 180 s; its log ends: ${fs.readFileSync(path.join(dataDir, 'worker.log'), 'utf8').slice(-600)}`)); }, 180_000);
    child.once('exit', (code) => { fs.closeSync(out); clearInterval(watch); clearTimeout(limit); resolve(code === 0 && fs.existsSync(path.join(dataDir, 'done')) ? 'done' : 'killed'); });
  });
}

describe('a process killed at random moments', () => {
  it(`${scale(12, 12)} kills in a row leave every run finished or failed clearly, with no repeated side effect`, async () => {
    const dataDir = tempDir('crash');
    const kills = scale(12, 12);
    const t0 = Date.now();
    let landed = 0;
    for (let i = 0; i < kills; i++) if ((await drive(dataDir, 2_500 + Math.floor(Math.random() * 9_000))) === 'killed') landed += 1;
    expect(await drive(dataDir, null)).toBe('done');

    const w = await dynamicWorld(() => 'ok', { dataDir });
    try {
      const runs = await w.runs.list(PERSONAL_SCOPE, 10_000);
      const top = runs.filter((r) => !r.parentRunId);
      expect(top).toHaveLength(TOP.length * PER_FLOW);
      expect(runs.filter((r) => ['pending', 'running'].includes(r.status))).toEqual([]);
      expect(runs.filter((r) => r.status === 'waiting')).toEqual([]);
      const unclear = runs.filter((r) => r.status === 'failed' && !/under way when the process stopped|was not repeated|runaway|Cancelled|cancelled/.test(r.failure ?? ''));
      expect(unclear.map((r) => r.failure)).toEqual([]);

      const lines = fs.readFileSync(path.join(dataDir, 'effects.log'), 'utf8').trim().split('\n').map((l) => l.split('|'));
      const posts = new Map<string, number>();
      for (const [kind, runId, nodeId] of lines) if (kind === 'http') posts.set(`${runId}:${nodeId}`, (posts.get(`${runId}:${nodeId}`) ?? 0) + 1);
      const doubled = [...posts].filter(([, n]) => n > 1);
      expect(doubled).toEqual([]);

      const finished = runs.filter((r) => r.status === 'finished');
      for (const r of finished.filter((x) => !x.parentRunId)) {
        const steps = await w.runs.steps(r.id);
        for (const s of steps.filter((x) => x.nodeId.startsWith('p'))) expect(posts.get(`${r.id}:${s.nodeId}`) ?? 0, `${r.id} ${s.nodeId}`).toBe(1);
      }
      const db = await w.runs.database();
      const orphanChildren = Number((await db.query<{ c: number }>("SELECT COUNT(*) AS c FROM run c JOIN run p ON p.id = c.parent_run_id WHERE c.state IN ('pending','running') AND p.state IN ('finished','failed','cancelled')"))[0].c);
      expect(orphanChildren).toBe(0);
      const failed = runs.filter((r) => r.status === 'failed');
      record('crash recovery', `${kills} random SIGKILLs (${landed} landed), ${top.length} runs of 7 kinds`, 'all terminal, no repeated side effect', { finished: finished.length, failedClearly: failed.length, failedByParentOnly: failed.filter((r) => /The workflow run/.test(r.failure ?? '')).length, httpEffects: posts.size, modelCalls: lines.filter((l) => l[0] === 'model').length, ms: Date.now() - t0 });
    } finally { await w.close(); }
  });
});
