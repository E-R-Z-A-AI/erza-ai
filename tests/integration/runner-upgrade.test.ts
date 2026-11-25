import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { node as foreach } from '../../server/src/features/workflows/nodes/flow/foreach/index.ts';
import { bareEnv, clean, exportWorld, OWNER, runner, SIGNER } from '../support/export-world.ts';
import { tempDir } from '../support/fixture.ts';

const LIMITS = {
  ragPrompt: 'Answer.', ragNotFound: 'Not found.', ragTopK: 4, ragMinScore: 0, ragSnippetChars: 200, ragQueryChars: 300, ragContextTurns: 4, searchLimit: 4, chatHistoryMax: 40, chatReplyTimeoutMs: 60_000,
  foreachMax: 5, routerContextChars: 2_000, guard: { regexChars: 200, textChars: 10_000, threshold: 0.7, checkPrompt: 'Judge.', retryPrompt: 'Again.' },
};

async function releases() {
  const w = exportWorld({ limits: LIMITS });
  const version = await w.publish(foreach.sample.definition);
  const service = w.service();
  const first = await service.export(version.workflowId, null, OWNER);
  const second = await service.export(version.workflowId, null, OWNER);
  const failing = await service.export(version.workflowId, null, OWNER, [{ kind: 'retrieval', name: 'no pack', question: 'anything', expectDocs: ['x.md'] }]);
  const publicKey = (await SIGNER.get()).publicKey;
  const root = tempDir('upgrade');
  const live = path.join(root, 'live');
  fs.cpSync(first.path, live, { recursive: true });
  const state = path.join(root, 'state');
  fs.mkdirSync(state);
  fs.writeFileSync(path.join(state, 'marker.txt'), 'before');
  const env = bareEnv({ RUNNER_TRUSTED_KEYS: publicKey, RUNNER_DEPLOYMENT: 'default' });
  const release = (dir: string) => JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')).release as number;
  const upgradeFrom = (next: string) => spawnSync(process.execPath, [path.join(next, 'runner', 'standalone', 'main.ts'), 'upgrade', '--live', live, '--state', state], { cwd: root, env, encoding: 'utf8' });
  const rollbackOf = () => spawnSync(process.execPath, [path.join(live, 'runner', 'standalone', 'main.ts'), 'rollback', '--live', live, '--state', state], { cwd: root, env, encoding: 'utf8' });
  return { second: () => clean(second.path), failing: () => clean(failing.path), live, state, env, release, upgradeFrom, rollbackOf };
}

describe('a non-chat bundle carries its limits', () => {
  it('foreach runs in the exported runner with the item limit from closure/limits.json', async () => {
    const w = exportWorld({ limits: { ...LIMITS, foreachMax: 1 } });
    const version = await w.publish(foreach.sample.definition);
    const dir = clean((await w.service().export(version.workflowId, null, OWNER)).path);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'closure', 'limits.json'), 'utf8'))).toMatchObject({ foreachMax: 1, linkHosts: [] });
    const input = path.join(tempDir('foreach-input'), 'input.json');
    fs.writeFileSync(input, JSON.stringify({ items: ['a'] }));
    expect(runner(dir, ['run', '--input', input]).last).toMatchObject({ status: 'finished' });
    fs.writeFileSync(input, JSON.stringify({ items: ['a', 'b'] }));
    expect(runner(dir, ['run', '--input', input]).last).toMatchObject({ status: 'failed', failure: expect.stringMatching(/at most 1/) });
  }, 180_000);
});

describe('upgrade and rollback (AC-40)', () => {
  it('does not switch when verify or a retrieval case fails, or while a runner holds the state folder', async () => {
    const r = await releases();
    const tampered = r.second();
    fs.appendFileSync(path.join(tampered, 'workflow.json'), ' ');
    const bad = r.upgradeFrom(tampered);
    expect(bad.status, bad.stdout + bad.stderr).toBe(1);
    expect(bad.stderr).toMatch(/did not verify/);
    const failing = r.upgradeFrom(r.failing());
    expect(failing.status).toBe(1);
    expect(failing.stderr).toMatch(/retrieval case/);
    fs.writeFileSync(path.join(r.state, 'lock'), String(process.pid));
    const held = r.upgradeFrom(r.second());
    expect(held.stderr).toMatch(/still uses the state folder/);
    expect(r.release(r.live)).toBe(1);
    expect(fs.existsSync(`${r.live}.previous`)).toBe(false);
    expect(fs.existsSync(`${r.state}.backup`)).toBe(false);
  }, 300_000);

  it('switches after the checks with a state backup, and rollback restores the previous release and the backup', async () => {
    const r = await releases();
    const up = r.upgradeFrom(r.second());
    expect(up.status, up.stdout + up.stderr).toBe(0);
    expect(r.release(r.live)).toBe(2);
    expect(r.release(`${r.live}.previous`)).toBe(1);
    expect(fs.readFileSync(path.join(`${r.state}.backup`, 'marker.txt'), 'utf8')).toBe('before');
    fs.writeFileSync(path.join(r.state, 'marker.txt'), 'after');
    expect(runner(r.live, ['verify'], r.env).code).toBe(0);
    const back = r.rollbackOf();
    expect(back.status, back.stdout + back.stderr).toBe(0);
    expect(r.release(r.live)).toBe(1);
    expect(r.release(`${r.live}.failed`)).toBe(2);
    expect(fs.readFileSync(path.join(r.state, 'marker.txt'), 'utf8')).toBe('before');
  }, 300_000);
});
