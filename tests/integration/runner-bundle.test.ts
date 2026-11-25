import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { generatePrivatePem, signerOf } from '../../server/src/features/export/sign/signer.ts';
import { imageProblem } from '../../server/src/features/export/deploy/docker.ts';
import { readiness } from '../../server/src/features/workflows/standalone/bundle/ready.ts';
import { runnerFiles } from '../../server/src/features/workflows/standalone/files.ts';
import { bareEnv, clean, exportWorld, OWNER, runner, serveRunner, setEvery, withNodes } from '../support/export-world.ts';
import { tempDir } from '../support/fixture.ts';

const flow = () => withNodes([setEvery('a', 'k', '1')], { k: { schema: {}, reducer: 'last' } });
const digest = `node@sha256:${'a'.repeat(64)}`;

async function delivered(audience = 'acme', image = '') {
  const w = exportWorld();
  const version = await w.publish(flow());
  const result = await w.service({}, { nodeImage: image }).export(version.workflowId, null, OWNER, [], { audience });
  const dir = clean(result.path);
  return { w, version, result, dir, env: bareEnv({ RUNNER_TRUSTED_KEYS: result.publicKey, RUNNER_DEPLOYMENT: audience }) };
}

describe('a signed delivery', () => {
  it('AC-1: verify passes, and a changed byte in any file or in the manifest names the problem', async () => {
    const d = await delivered();
    const good = runner(d.dir, ['verify'], d.env);
    expect(good.code).toBe(0);
    expect(good.out).toContain('release 1 for acme');
    const manifest = JSON.parse(fs.readFileSync(path.join(d.dir, 'manifest.json'), 'utf8'));
    expect(manifest.files.map((f: { path: string }) => f.path)).toEqual(expect.arrayContaining(['workflow.json', 'runner/standalone/main.ts', 'env.schema.json']));
    expect(manifest.files.map((f: { path: string }) => f.path)).not.toContain('manifest.json');

    const wf = path.join(d.dir, 'workflow.json');
    const before = fs.readFileSync(wf, 'utf8');
    fs.writeFileSync(wf, before.replace('"k"', '"j"'));
    const changed = runner(d.dir, ['verify'], d.env);
    expect(changed.code).not.toBe(0);
    expect(changed.err).toContain('workflow.json');
    fs.writeFileSync(wf, before);

    const mf = path.join(d.dir, 'manifest.json');
    fs.writeFileSync(mf, fs.readFileSync(mf, 'utf8').replace('"release": 1', '"release": 9'));
    const forged = runner(d.dir, ['verify'], d.env);
    expect(forged.code).not.toBe(0);
    expect(forged.err).toMatch(/signature/);

    fs.writeFileSync(path.join(d.dir, 'runner', 'extra.ts'), 'export {};');
    expect(runner(d.dir, ['run'], bareEnv()).code).toBe(1);
  });

  it('AC-2: serve refuses a bundle without keys, with an unknown key, and run always checks hashes', async () => {
    const d = await delivered();
    expect(runner(d.dir, ['serve'], bareEnv({ RUNNER_DEPLOYMENT: 'acme' })).err).toContain('RUNNER_TRUSTED_KEYS');
    const other = signerOf(generatePrivatePem()).publicKey;
    const unknown = runner(d.dir, ['serve'], bareEnv({ RUNNER_TRUSTED_KEYS: other, RUNNER_DEPLOYMENT: 'acme' }));
    expect(unknown.code).toBe(1);
    expect(unknown.err).toContain('not in RUNNER_TRUSTED_KEYS');
    expect(runner(d.dir, ['run'], bareEnv()).code).toBe(0);
    fs.appendFileSync(path.join(d.dir, 'workflow.json'), ' ');
    const tampered = runner(d.dir, ['run'], bareEnv());
    expect(tampered.code).toBe(1);
    expect(tampered.err).toContain('workflow.json');
  });

  it('AC-3: a bundle for another audience does not start', async () => {
    const d = await delivered('acme');
    const wrong = runner(d.dir, ['serve'], bareEnv({ RUNNER_TRUSTED_KEYS: d.result.publicKey, RUNNER_DEPLOYMENT: 'globex' }));
    expect(wrong.code).toBe(1);
    expect(wrong.err).toContain('globex');
    expect(runner(d.dir, ['serve'], bareEnv({ RUNNER_TRUSTED_KEYS: d.result.publicKey })).err).toContain('RUNNER_DEPLOYMENT');
  });

  it('AC-4: a lower release starts only with --allow-downgrade', async () => {
    const w = exportWorld();
    const version = await w.publish(flow());
    const first = await w.service().export(version.workflowId, null, OWNER, [], { audience: 'acme' });
    const second = await w.service().export(version.workflowId, null, OWNER, [], { audience: 'acme' });
    const other = await w.service().export(version.workflowId, null, OWNER, [], { audience: 'globex' });
    expect([first.summary.release, second.summary.release, other.summary.release]).toEqual([1, 2, 1]);
    const state = tempDir('state');
    const env = bareEnv({ RUNNER_TRUSTED_KEYS: first.publicKey, RUNNER_DEPLOYMENT: 'acme', RUNNER_STATE_DIR: state });
    const up = await serveRunner(clean(second.path), env);
    await up.stop();
    const down = runner(clean(first.path), ['serve'], env);
    expect(down.code).toBe(1);
    expect(down.err).toContain('--allow-downgrade');
    const allowed = await serveRunner(clean(first.path), env, ['--allow-downgrade']);
    await allowed.stop();
  }, 60_000);

  it('AC-7: /healthz lives, /readyz lists reasons without values, and health exits to match', async () => {
    const w = exportWorld();
    const secret = 'sk-ant-api03-READYZVALUE0123456789abcdef';
    const version = await w.publish(withNodes([{ id: 'ask', type: 'model.call', config: { profileId: 'fake', prompt: 'Hi {{env.GREETEE}}', output: 'answer' } }], { answer: { schema: { type: 'string' }, reducer: 'last' } }));
    const result = await w.service({ 'profile/fake': { runtime: 'api', model: 'm', baseUrl: 'https://models.example.test/v1', keyEnv: 'FAKE_KEY' } }).export(version.workflowId, null, OWNER, [], { audience: 'acme' });
    const dir = clean(result.path);
    const base = { RUNNER_TRUSTED_KEYS: result.publicKey, RUNNER_DEPLOYMENT: 'acme', RUNNER_STATE_DIR: tempDir('state') };
    const down = await serveRunner(dir, bareEnv(base));
    try {
      expect((await fetch(`${down.url}/healthz`)).status).toBe(200);
      const res = await fetch(`${down.url}/readyz`);
      expect(res.status).toBe(503);
      const body = await res.json() as { ready: boolean; reasons: string[]; release: number };
      expect(body.reasons.join(' ')).toContain('FAKE_KEY, GREETEE');
      expect(body.release).toBe(1);
      expect(runner(dir, ['health'], bareEnv({ ...base, RUNNER_PORT: String(down.port) })).code).toBe(1);
    } finally { await down.stop(); }
    const up = await serveRunner(dir, bareEnv({ ...base, FAKE_KEY: secret, GREETEE: 'Sam', RUNNER_STATE_DIR: tempDir('state') }));
    try {
      const ready = await fetch(`${up.url}/readyz`);
      expect(ready.status).toBe(200);
      expect(JSON.stringify(await ready.json())).not.toContain(secret);
      expect(runner(dir, ['health'], bareEnv({ RUNNER_PORT: String(up.port) })).code).toBe(0);
    } finally { await up.stop(); }
  }, 60_000);

  it('AC-7: readiness names an unwritable state folder and an unreadable pack', () => {
    const verified = { ok: true as const, signed: true, manifest: { release: 1 } as never };
    const state = readiness({ verified, missing: [], stateDir: path.join(tempDir('x'), 'missing', 'deeper'), pack: { ok: false, reason: 'chunks.jsonl is missing' } });
    expect(state.ready).toBe(false);
    expect(state.reasons.join(' ')).toMatch(/not writable.*chunks\.jsonl is missing/);
    expect(readiness({ verified: { ok: false, reason: 'changed' }, missing: [], stateDir: tempDir('ok'), pack: null }).reasons[0]).toContain('did not verify');
  });
});

describe('the runner source', () => {
  it('AC-8: no bundled file imports a package', () => {
    const bad: string[] = [];
    for (const { to: rel, text } of runnerFiles().filter((f) => f.to.endsWith('.ts'))) {
      for (const m of text.matchAll(/^(?:import|export)\s+(?!type\b)[^;'"]*?from\s+'([^']+)'|^import\s+'([^']+)'/gm)) {
        const spec = m[1] ?? m[2]!;
        if (!spec.startsWith('.') && !spec.startsWith('node:')) bad.push(`${rel}: ${spec}`);
      }
    }
    expect(bad).toEqual([]);
  });
});

describe('docker files', () => {
  it('AC-9: none without an image, a refusal for a tag, and hardened files for a digest', async () => {
    const none = await delivered('acme', '');
    expect(none.result.files.some((f) => f.startsWith('deploy/'))).toBe(false);
    expect(none.result.summary.deploy).toMatchObject({ files: false, note: expect.stringContaining('ACC_DELIVERY_NODE_IMAGE') });
    expect(imageProblem('node:22')).toMatch(/digest/);
    const w = exportWorld();
    const version = await w.publish(flow());
    await expect(w.service({}, { nodeImage: 'node:22' }).export(version.workflowId, null, OWNER)).rejects.toThrow(/digest/);

    const d = await delivered('acme', digest);
    expect(d.result.files).toEqual(expect.arrayContaining(['deploy/Dockerfile', 'deploy/compose.yaml', 'deploy/UPGRADE.md', 'DATA-FLOWS.md', 'LICENSE.md']));
    const docker = fs.readFileSync(path.join(d.result.path, 'deploy/Dockerfile'), 'utf8');
    const compose = fs.readFileSync(path.join(d.result.path, 'deploy/compose.yaml'), 'utf8');
    expect(docker).toContain(`FROM ${digest}`);
    expect(docker).toMatch(/USER node/);
    expect(docker).toMatch(/HEALTHCHECK .*"health"/);
    expect(docker).toContain('NODE_ENV=production');
    for (const needle of ['read_only: true', 'cap_drop: [ALL]', 'no-new-privileges:true', 'init: true', 'mem_limit', 'state:/state', 'RUNNER_STATE_DIR: /state']) expect(compose).toContain(needle);
  });
});
