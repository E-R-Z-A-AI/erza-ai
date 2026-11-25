import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { failingReads } from '../support/get-sweep.ts';
import { LEGACY_ENGINE, OLD_VERSIONS, oldDataFolder } from '../support/old-data.ts';
import { startServer, type ServerProcess } from '../support/server-process.ts';
import { sleep, until } from '../support/workflow-http.ts';

// tests/fixtures/old-data holds what an older ERZA wrote: each folder was made by running that version's own code
// (commits 2a85e9f, ad9bd5d, 2e928fe and 5ca1a75), with project paths made neutral. The last one also has the
// workflow tables, built from the SQL that version shipped, and a run its library adapter had started.
const running: ServerProcess[] = [];
const start = async (dir: string) => { const s = await startServer(dir, { ACC_WORKFLOW_SWEEP_MS: '300' }); running.push(s); return s; };
afterEach(async () => { await Promise.all(running.splice(0).map((s) => s.stop())); });

type Json = any;
async function snapshot(s: ServerProcess) {
  const get = async (route: string) => (await s.api<Json>(route)).body;
  const runs = ((await get('/api/workflow-runs')).runs as Json[]).map((r) => [r.id, r.adapter, r.status, r.failure]).sort();
  return {
    projects: (await get('/api/projects')).projects.map((p: Json) => [p.id, p.name, p.path]),
    sessions: (await get('/api/sessions')).sessions.map((x: Json) => [x.id, x.title, x.status]),
    schedules: (await get('/api/schedules')).schedules.map((x: Json) => [x.id, x.title, x.enabled]),
    personas: (await get('/api/personas')).personas.map((x: Json) => [x.id, x.name]),
    memory: (await get('/api/memory')).entries.map((x: Json) => x.text).sort(),
    workflows: (await get('/api/workflows')).workflows.map((x: Json) => [x.id, x.name, x.publishedVersionId]).sort(),
    runs,
  };
}

describe('data written by older versions of ERZA', () => {
  for (const version of OLD_VERSIONS) {
    it(`loads in full, and a second start changes nothing (${version})`, async () => {
      const dir = await oldDataFolder(version);
      const first = await start(dir);
      const seen = await snapshot(first);
      expect(await failingReads(first)).toEqual([]);
      expect(first.output()).not.toMatch(/could not be read|unreadable|could not be opened/);

      expect(seen.projects).toHaveLength(1);
      expect(seen.projects[0][2]).toMatch(/^C:\/old\/acc-seed-/);
      expect(seen.sessions.map((x: string[]) => x[1])).toEqual(['hello old']);
      expect(seen.schedules.map((x: string[]) => x[1])).toEqual(['Morning']);
      expect(seen.memory).toEqual(['Prefers short answers.', 'Uses PowerShell on Windows.']);
      const sessionId = seen.sessions[0][0];
      const transcript = JSON.stringify((await first.api(`/api/sessions/${sessionId}`)).body);
      expect(transcript).toContain('hello old');
      expect(seen.personas).toHaveLength(version === 'before-structured-store' || version === 'library-engine-era' ? 1 : 0);
      expect(seen.workflows).toHaveLength(version === 'library-engine-era' ? 4 : 0);

      await first.stop();
      const before = fs.readdirSync(dir).sort();
      const second = await start(dir);
      expect(await snapshot(second)).toEqual(seen);
      expect(fs.readdirSync(dir).sort().filter((n) => !n.endsWith('.lock') && n !== 'token')).toEqual(before.filter((n) => !n.endsWith('.lock') && n !== 'token'));
    }, 120_000);
  }

  it('keeps an approval an older ERZA left open answerable, and ends a run of the removed library engine with a reason', async () => {
    const dir = await oldDataFolder('library-engine-era');
    const s = await start(dir);
    const runs = ((await s.api<Json>('/api/workflow-runs')).body.runs as Json[]);
    const own = runs.find((r) => r.adapter === 'own' && r.status === 'waiting');
    const gone = runs.find((r) => r.adapter === LEGACY_ENGINE);
    const finished = runs.find((r) => r.status === 'finished');
    expect(finished?.output ?? (await s.api<Json>(`/api/workflow-runs/${finished.id}`)).body.run.values).toMatchObject({ k: 'v' });

    await until(async () => (await s.api<Json>(`/api/workflow-runs/${gone.id}`)).body.run.status === 'failed', 15_000, 'the removed engine run to end');
    const ended = (await s.api<Json>(`/api/workflow-runs/${gone.id}`)).body.run;
    expect(ended.failure).toContain(`${LEGACY_ENGINE} engine`);
    expect(ended.openInterrupts).toEqual([]);
    const inbox = (await s.api<Json>('/api/inbox')).body.items as Json[];
    expect(inbox.filter((i) => i.kind === 'approval').map((i) => i.detail)).toEqual(['Old approval: go on?']);
    expect(s.output()).not.toContain('could not be continued');

    const waiting = (await s.api<Json>(`/api/workflow-runs/${own.id}`)).body.run;
    expect(waiting.status).toBe('waiting');
    const answer = await s.api(`/api/workflow-runs/${own.id}/interrupts/${waiting.openInterrupts[0].id}`, { method: 'POST', body: { decision: 'approve' } });
    expect(answer.status).toBe(200);
    const done = await until(async () => { const r = (await s.api<Json>(`/api/workflow-runs/${own.id}`)).body.run; return r.status === 'finished' && r; }, 20_000, 'the old approval to finish');
    expect(done.values).toMatchObject({ k: 'after' });
  }, 120_000);

  it('starts when a setting still names the removed library engine, saved or in the environment', async () => {
    const dir = await oldDataFolder('before-structured-store');
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ values: { ACC_WORKFLOW_ENGINE: LEGACY_ENGINE } }));
    const saved = await start(dir);
    expect((await saved.api('/api/workflows')).status).toBe(200);
    await sleep(1_500);
    expect(saved.output().split('names an engine that was removed')).toHaveLength(2);
    await saved.stop();
    const env = await startServer(await oldDataFolder('before-structured-store'), { ACC_WORKFLOW_ENGINE: LEGACY_ENGINE });
    running.push(env);
    expect((await env.api('/api/workflows')).status).toBe(200);
    await sleep(1_500);
    expect(env.output().split('names an engine that was removed')).toHaveLength(2);
  }, 120_000);
});
