import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { WorkflowDefinition, WorkflowPin, WorkflowVersion } from '../../contracts/workflows.ts';
import { ExportService, ExportStore, Importer, type ClosureKind, type ClosureSource } from '../../server/src/features/export/index.ts';
import { fixedSigner, generatePrivatePem } from '../../server/src/features/export/sign/signer.ts';
import { celLanguage, WorkflowStore } from '../../server/src/features/workflows/index.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { redactSecrets } from '../../server/src/shared/redact.ts';
import { makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { publishViaStore } from '../support/workflow-manifest.ts';

const str = { type: 'string' };
const PERSONAL = { kind: 'personal' as const, id: 'owner' };
const OWNER = 'person:owner';
const SIGNER = fixedSigner(generatePrivatePem());
const FAKE_KEY = 'fake-provider-key-0123456789';
const ExpressionOf = (src: string) => ({ lang: 'cel' as const, src });

const FLOW: WorkflowDefinition = {
  schemaVersion: 1,
  inputs: { type: 'object', properties: { topic: str } },
  outputs: { type: 'object', properties: { result: str } },
  state: { title: { schema: str, reducer: 'last' }, note: { schema: str, reducer: 'last' }, result: { schema: str, reducer: 'last' } },
  entry: 'start',
  nodes: [
    { id: 'start', type: 'trigger.manual', config: {} },
    { id: 'shout', type: 'data.set', config: { key: 'title', value: ExpressionOf('upper(inputs.topic)') } },
    { id: 'route', type: 'flow.router', config: { cases: ['long'] } },
    { id: 'approve', type: 'human.approval', config: { message: 'Go on?', output: 'note' } },
    { id: 'finish', type: 'data.set', config: { key: 'result', value: ExpressionOf('state.title + "!"') } },
    { id: 'short', type: 'data.set', config: { key: 'result', value: ExpressionOf('"short"') } },
    { id: 'end', type: 'flow.end', config: {} },
  ],
  edges: [
    { from: 'start', fromPort: 'next', to: 'shout', toPort: 'in' },
    { from: 'shout', fromPort: 'next', to: 'route', toPort: 'in' },
    { from: 'route', fromPort: 'long', to: 'approve', toPort: 'in', when: ExpressionOf('size(inputs.topic) > 5') },
    { from: 'route', fromPort: 'default', to: 'short', toPort: 'in' },
    { from: 'approve', fromPort: 'approved', to: 'finish', toPort: 'in' },
    { from: 'approve', fromPort: 'rejected', to: 'end', toPort: 'in' },
    { from: 'finish', fromPort: 'next', to: 'end', toPort: 'in' },
    { from: 'short', fromPort: 'next', to: 'end', toPort: 'in' },
  ],
};

const withNodes = (extra: WorkflowDefinition['nodes'], state: WorkflowDefinition['state'] = {}): WorkflowDefinition => {
  const chain = [{ id: 'start' }, ...extra, { id: 'end' }];
  return {
    schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state, entry: 'start',
    nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, ...extra, { id: 'end', type: 'flow.end', config: {} }],
    edges: chain.slice(1).map((n, i) => ({ from: chain[i].id, fromPort: 'next', to: n.id, toPort: 'in' })),
  };
};

const modelFlow = (profileId: string, prompt: string): WorkflowDefinition => withNodes([{ id: 'ask', type: 'model.call', config: { profileId, prompt, output: 'answer' } }], { answer: { schema: str, reducer: 'last' } });

function setup() {
  const dataDir = tempDir('export-data');
  const databases = new DatabaseProviders({ dataDir, databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 });
  const workflows = new WorkflowStore({ databases, lang: celLanguage(2_000), nameChars: 120, published: () => {} });
  const store = new ExportStore(databases);
  const audits: string[] = [];
  const service = (content: Record<string, unknown> = {}, extraPrivate: string[] = [], image = '') => {
    const source: ClosureSource = { get: (kind: ClosureKind, id: string) => (`${kind}/${id}` in content ? { content: content[`${kind}/${id}`] } : null) };
    return new ExportService({
      dir: tempDir('export-out'), store, source, audit: (n) => audits.push(n.action), signer: SIGNER, nodeImage: image, licenseText: null,
      version: async (wid, vid) => { const { workflow } = await workflows.get(wid); return workflows.version(wid, vid ?? workflow.publishedVersionId!); },
      isPublished: async (wid, vid) => (await workflows.get(wid)).workflow.publishedVersionId === vid,
      private: (v: WorkflowVersion) => [v.workflowId, v.id, v.publishedBy, 'personal:owner', os.homedir(), dataDir, ...extraPrivate],
    });
  };
  const publish = async (definition: WorkflowDefinition, pins: WorkflowPin[] = []) => {
    const { workflow } = await workflows.create(`Export ${Math.random()}`, PERSONAL, OWNER);
    await workflows.saveDraft(workflow.id, 1, definition, { nodes: {} });
    return (await publishViaStore(workflows, workflow.id, OWNER, pins)).version;
  };
  return { databases, workflows, store, service, publish, audits };
}

const files = (dir: string): string[] => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name));
const clean = (from: string): string => { const to = tempDir('export-clean'); fs.cpSync(from, to, { recursive: true }); return to; };
const bareEnv = (extra: Record<string, string> = {}): NodeJS.ProcessEnv => ({ PATH: tempDir('empty-path'), SystemRoot: process.env.SystemRoot ?? '', TEMP: os.tmpdir(), ...extra });

function runner(dir: string, args: string[], env: NodeJS.ProcessEnv = bareEnv()) {
  const r = spawnSync(process.execPath, ['runner/standalone/main.ts', ...args], { cwd: dir, env, encoding: 'utf8', timeout: 60_000 });
  const lines = r.stdout.trim().split('\n').filter(Boolean);
  let last: Record<string, unknown> = {};
  try { last = JSON.parse(lines[lines.length - 1]); } catch { /* not a run result */ }
  return { code: r.status, out: r.stdout, err: r.stderr, last };
}

// spawnSync would stall the in-process fake model the child talks to.
function runnerAsync(dir: string, args: string[], env: NodeJS.ProcessEnv): Promise<{ code: number | null; last: Record<string, unknown> }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['runner/standalone/main.ts', ...args], { cwd: dir, env, stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('exit', (code) => resolve({ code, last: JSON.parse(out.trim().split(String.fromCharCode(10)).pop() || '{}') }));
  });
}

const input = (dir: string, value: unknown): string => { const f = path.join(dir, 'input.json'); fs.writeFileSync(f, JSON.stringify(value)); return f; };

function fakeModel(): Promise<{ url: string; seen: { auth?: string; prompt?: string }[]; close: () => void }> {
  const seen: { auth?: string; prompt?: string }[] = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seen.push({ auth: req.headers.authorization, prompt: (JSON.parse(body).messages?.[0]?.content as string) });
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { content: 'hello from the fake' } }] }));
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${(server.address() as net.AddressInfo).port}/v1`, seen, close: () => server.close() })));
}

const freePort = (): Promise<number> => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); }); });

describe('client export', () => {
  it('AC-1 and the standalone rule: a flow-and-transform export runs in a clean folder with no ERZA and no install', async () => {
    const t = setup();
    const version = await t.publish(FLOW);
    const result = await t.service().export(version.workflowId, null, OWNER);
    expect(result.files).toEqual(expect.arrayContaining(['workflow.json', 'env.schema.json', '.env.example', 'README.md', 'runner/package.json', 'runner/package-lock.json', 'runner/standalone/main.ts', 'closure/index.json', 'knowledge/knowledge.json', 'evals/dataset.json']));
    expect(t.audits).toContain('workflow.exported');
    expect(fs.readFileSync(path.join(result.path, 'README.md'), 'utf8')).toMatch(/RUNNER_MAX_BODY_BYTES.*RUNNER_BODY_TIMEOUT_MS.*RUNNER_RATE_LIMIT.*RUNNER_RATE_WINDOW_MS/s);

    const dir = clean(result.path);
    expect(files(dir).some((f) => f.includes('node_modules'))).toBe(false);
    const short = runner(dir, ['run', '--input', input(dir, { topic: 'hi' })]);
    expect(short.code).toBe(0);
    expect(short.last).toMatchObject({ status: 'finished', output: { result: 'short', title: 'HI' } });

    const long = runner(dir, ['run', '--input', input(dir, { topic: 'a long topic' })]);
    expect(long.code).toBe(0);
    expect(long.last.status).toBe('waiting');
    expect(long.last.waitingOn).toHaveLength(1);
    const done = runner(dir, ['run', '--resume', long.last.runId as string, '--decision', 'approve']);
    expect(done.last).toMatchObject({ status: 'finished', output: { result: 'A LONG TOPIC!' } });
  });

  it('a switched-off step is skipped by the exported runner too, and the run goes on along its exit', async () => {
    const t = setup();
    const set = (id: string, key: string, n: number) => ({ id, type: 'data.set', config: { key, value: ExpressionOf(String(n)) } });
    const keys = { ka: { schema: {}, reducer: 'last' as const }, kb: { schema: {}, reducer: 'last' as const }, kc: { schema: {}, reducer: 'last' as const } };
    const version = await t.publish(withNodes([set('a', 'ka', 1), { ...set('b', 'kb', 2), disabled: true }, set('c', 'kc', 3)], keys));
    const dir = clean((await t.service().export(version.workflowId, null, OWNER)).path);
    const out = runner(dir, ['run', '--input', input(dir, {})]);
    expect(out.last).toMatchObject({ status: 'finished', output: { ka: 1, kb: null, kc: 3 } });
  });

  it('AC-1: a model step runs on the client key against its own endpoint; the key is read from .env, never exported', async () => {
    const t = setup();
    const fake = await fakeModel();
    const profile = { runtime: 'api', model: 'fake-model', baseUrl: fake.url, keyEnv: 'FAKE_PROVIDER_KEY' };
    const version = await t.publish(modelFlow('fake', 'Greet {{env.GREETEE}}.'));
    const result = await t.service({ 'profile/fake': profile }).export(version.workflowId, null, OWNER);
    const schema = JSON.parse(fs.readFileSync(path.join(result.path, 'env.schema.json'), 'utf8'));
    expect(schema.env.map((e: { name: string }) => e.name)).toEqual(['FAKE_PROVIDER_KEY', 'GREETEE']);
    expect(schema.models).toEqual([{ stepId: 'ask', provider: '127.0.0.1', model: 'fake-model' }]);
    expect(schema.egressHosts).toEqual(['127.0.0.1']);
    expect(fs.readFileSync(path.join(result.path, '.env.example'), 'utf8')).toMatch(/^FAKE_PROVIDER_KEY=\nGREETEE=\n\n# .*\n# RUNNER_MAX_BODY_BYTES=1000000\n/);

    const dir = clean(result.path);
    const missing = runner(dir, ['run'], bareEnv());
    expect(missing.code).toBe(1);
    expect(missing.last.failure).toContain('FAKE_PROVIDER_KEY, GREETEE');

    fs.writeFileSync(path.join(dir, '.env'), `FAKE_PROVIDER_KEY=${FAKE_KEY}\nGREETEE=Sam\n`);
    const ok = await runnerAsync(dir, ['run'], bareEnv());
    expect(ok.code).toBe(0);
    expect(ok.last).toMatchObject({ status: 'finished', output: { answer: 'hello from the fake' } });
    expect(fake.seen).toEqual([{ auth: `Bearer ${FAKE_KEY}`, prompt: expect.stringContaining('Greet Sam.') }]);
    fake.close();
  });

  it('refuses a step the runner does not ship, naming the step', async () => {
    const t = setup();
    const card = withNodes([{ id: 'mark', type: 'board.card', config: { status: 'done' } }]);
    const version = await t.publish(card);
    await expect(t.service().export(version.workflowId, null, OWNER)).rejects.toThrow(/Step "mark" cannot be exported, because it moves a card/);
  });

  it('refuses a step with an expectation, which the runner cannot check without a project folder', async () => {
    const t = setup();
    const version = await t.publish(withNodes([{ id: 'mark', type: 'data.set', config: { key: 'note', value: ExpressionOf('"x"') }, expects: { files: ['out/report.md'] } }], { note: { schema: str, reducer: 'last' } }));
    await expect(t.service().export(version.workflowId, null, OWNER)).rejects.toThrow(/Step "mark" has an expectation/);
  });

  it('refuses an agent loop step, which needs the MCP connections and Inbox of ERZA', async () => {
    const t = setup();
    const version = await t.publish(withNodes([{ id: 'loop', type: 'agent.loop', config: { profileId: 'p', prompt: 'go', tools: [{ connectionId: 'c', tool: 'x' }], output: 'out' } }], { out: { schema: str, reducer: 'last' } }));
    await expect(t.service().export(version.workflowId, null, OWNER)).rejects.toThrow(/Step "loop" cannot be exported, because it calls the MCP connections kept in ERZA/);
  });

  it('AC-2: a persona step is refused up front, because the runner drives no harness session', async () => {
    const t = setup();
    const def = withNodes([{ id: 'write', type: 'agent.persona', config: { personaId: 'writer', prompt: 'Draft.', output: 'draft' } }], { draft: { schema: str, reducer: 'last' } });
    const version = await t.publish(def);
    await expect(t.service({ 'persona/writer': { name: 'Writer', instructions: 'Write.', profileId: 'cc', denies: [] }, 'profile/cc': { runtime: 'claude-code', model: null, baseUrl: null, keyEnv: null } }).export(version.workflowId, null, OWNER)).rejects.toThrow(/Step "write" cannot be exported, because it needs an agent session/);
  });

  it('AC-3: a reference outside the closure cannot be exported, and the error names it', async () => {
    const t = setup();
    const version = await t.publish(FLOW, [{ kind: 'tool', id: 'search-web', versionOrHash: 'abc' }]);
    await expect(t.service().export(version.workflowId, null, OWNER)).rejects.toThrow(/tool "search-web" \(pinned by the version\) is outside the closure/);
    const profileGone = await t.publish(modelFlow('ghost', 'x'));
    await expect(t.service().export(profileGone.workflowId, null, OWNER)).rejects.toThrow(/profile "ghost" \(used by step "ask"\)/);
  });

  it('AC-4: a tool config holding a literal token cannot be exported, and the lint names the field', async () => {
    const t = setup();
    const version = await t.publish(FLOW, [{ kind: 'tool', id: 'gh', versionOrHash: 'abc' }]);
    const token = `ghp_${'a1B2c3D4e5'.repeat(4)}`;
    const refused = t.service({ 'tool/gh': { server: 'github', config: { token } } }).export(version.workflowId, null, OWNER);
    await expect(refused).rejects.toThrow(/closure\/tool\/gh\.json\.config\.token holds what looks like a literal secret/);
    await expect(refused).rejects.not.toThrow(token);
    const named = t.service({ 'tool/gh': { server: 'github', config: { token: '{{secret.GITHUB_TOKEN}}' } } });
    const ok = await named.export(version.workflowId, null, OWNER);
    expect(JSON.parse(fs.readFileSync(path.join(ok.path, 'env.schema.json'), 'utf8')).secrets).toEqual([expect.objectContaining({ name: 'GITHUB_TOKEN' })]);
    expect(fs.readFileSync(path.join(ok.path, '.env.example'), 'utf8')).toMatch(/^GITHUB_TOKEN=\n\n# /);
  });

  it('AC-5: a real export holds no owner id, email, scope id, key, env value or private path', async () => {
    const t = setup();
    const fake = await fakeModel();
    const email = 'owner.person@example.test';
    const secretInEnv = 'sk-ant-api03-ENVVALUE0123456789abcdef0123';
    process.env.FAKE_PROVIDER_KEY = secretInEnv;
    try {
      const version = await t.publish(modelFlow('fake', 'Greet {{env.GREETEE}} and {{secret.TOKEN}}.'));
      const result = await t.service({ 'profile/fake': { runtime: 'api', model: 'm', baseUrl: fake.url, keyEnv: 'FAKE_PROVIDER_KEY' } }, [email]).export(version.workflowId, null, OWNER);
      const forbidden = [version.workflowId, version.id, version.publishedBy, OWNER, 'personal:owner', 'scope', email, secretInEnv, os.homedir(), os.userInfo().username, tempDir('x').split(path.sep).slice(0, 3).join(path.sep)].filter((s) => s.length >= 4);
      for (const file of files(result.path)) {
        const body = fs.readFileSync(file, 'utf8');
        if (file.includes(`${path.sep}runner${path.sep}`) || file.endsWith('manifest.json')) continue;
        for (const f of forbidden) expect(body.toLowerCase(), `${path.relative(result.path, file)} must not hold ${f}`).not.toContain(f.toLowerCase());
        expect(redactSecrets(body).redacted, path.relative(result.path, file)).toBe(0);
      }
      for (const file of files(path.join(result.path, 'runner'))) for (const f of [os.homedir(), os.userInfo().username, version.workflowId]) expect(fs.readFileSync(file, 'utf8')).not.toContain(f);
    } finally { delete process.env.FAKE_PROVIDER_KEY; fake.close(); }

    const leaky = await t.publish(modelFlow('fake', 'Mail owner.person@example.test with the result.'));
    await expect(t.service({ 'profile/fake': { runtime: 'api', model: 'm', baseUrl: 'http://x.test/v1', keyEnv: null } }, [email]).export(leaky.workflowId, null, OWNER)).rejects.toThrow(/workflow\.json: definition\.nodes\[1\]\.config\.prompt holds an identifier or path that belongs to the owner/);
    const pathy = await t.publish(modelFlow('fake', `Read ${path.join(os.homedir(), 'notes.txt')}.`));
    await expect(t.service({ 'profile/fake': { runtime: 'api', model: 'm', baseUrl: 'http://x.test/v1', keyEnv: null } }).export(pathy.workflowId, null, OWNER)).rejects.toThrow(/prompt holds an identifier or path/);
  });

  it('AC-6: a run paused at an approval resumes over POST /run after the runner restarts', async () => {
    const t = setup();
    const version = await t.publish(FLOW);
    const exported = await t.service().export(version.workflowId, null, OWNER);
    const dir = clean(exported.path);
    const port = await freePort();
    const env = bareEnv({ RUNNER_PORT: String(port), RUNNER_TRUSTED_KEYS: exported.publicKey, RUNNER_DEPLOYMENT: 'default' });
    const start = async (): Promise<ChildProcess> => {
      const child = spawn(process.execPath, ['runner/standalone/main.ts', 'serve'], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
      await new Promise<void>((resolve, reject) => { child.stdout!.on('data', (d) => String(d).includes('Listening') && resolve()); child.on('exit', () => reject(new Error('runner exited'))); });
      return child;
    };
    const post = async (body: unknown, headers: Record<string, string> = {}) => (await fetch(`http://127.0.0.1:${port}/run`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })).text();
    const state = (sse: string) => JSON.parse(/event: state\ndata: (.*)\n/.exec(sse)![1]);

    let child = await start();
    try {
      const first = await post({ input: { topic: 'a long topic' } }, { 'Idempotency-Key': 'k1' });
      expect(first).toContain('event: interrupt');
      const waiting = state(first);
      expect(waiting.status).toBe('waiting');
      expect((await post({ input: { topic: 'a long topic' } }, { 'Idempotency-Key': 'k1' })).includes(waiting.runId)).toBe(true);
      child.kill();
      await new Promise((r) => child.on('exit', r));
      child = await start();
      const resumed = state(await post({ runId: waiting.runId, resume: { decision: 'approve' } }));
      expect(resumed).toMatchObject({ status: 'finished', output: { result: 'A LONG TOPIC!' } });
      expect(JSON.parse(await post({ runId: waiting.runId, resume: { decision: 'approve' } }).then((s) => /event: error\ndata: (.*)\n/.exec(s)![1])).error).toContain('not waiting');
    } finally { child.kill(); }
  });

  it('AC-7: importing an export into an empty ERZA and removing it by its receipt leaves no row behind', async () => {
    const sender = setup();
    const version = await sender.publish(FLOW);
    const exported = await sender.service().export(version.workflowId, null, OWNER);

    const receiver = setup();
    const importer = new Importer({ store: receiver.store, fileBytes: 1_000_000, zip: { files: 200, unpackedBytes: 20_000_000 }, adopt: (name, def) => receiver.workflows.adopt(name, PERSONAL, 'person:other', def), drop: (c) => receiver.workflows.drop(c) });
    const { receipt } = await importer.import(exported.path, 'Imported');
    expect(receipt.created.map((c) => c.kind).sort()).toEqual(['workflow', 'workflow-draft']);
    const db = await receiver.databases.store('structured');
    const count = async (sql: string, id: string) => Number((await db.query<{ n: string }>(sql, [id]))[0].n);
    const workflowId = receipt.created.find((c) => c.kind === 'workflow')!.id;
    expect(await count('SELECT count(*) AS n FROM workflow WHERE id = $1', workflowId)).toBe(1);
    expect((await receiver.workflows.get(workflowId)).workflow.publishedVersionId).toBeNull();

    await importer.remove(receipt.importId);
    expect(await count('SELECT count(*) AS n FROM workflow WHERE id = $1', workflowId)).toBe(0);
    expect(await count('SELECT count(*) AS n FROM workflow_draft WHERE workflow_id = $1', workflowId)).toBe(0);
    expect(await count('SELECT count(*) AS n FROM workflow_version WHERE workflow_id = $1', workflowId)).toBe(0);
    expect(await count('SELECT count(*) AS n FROM import_receipt WHERE import_id = $1', receipt.importId)).toBe(0);

    const tampered = path.join(exported.path, 'workflow.json');
    fs.writeFileSync(tampered, fs.readFileSync(tampered, 'utf8').replace('Go on?', 'Go on, please?'));
    await expect(importer.import(exported.path, 'Imported')).rejects.toThrow(/does not match its own hash/);
  });

  it('AC-8: the shipped evals run with one command and a failing eval exits non-zero', async () => {
    const t = setup();
    const version = await t.publish(FLOW);
    const good = [
      { name: 'short topic', input: { topic: 'hi' }, expect: { status: 'finished', values: { result: 'short' } } },
      { name: 'approved long topic', input: { topic: 'a long topic' }, decisions: ['approve'], expect: { status: 'finished', values: { result: 'A LONG TOPIC!' } } },
    ];
    const passing = runner(clean((await t.service().export(version.workflowId, null, OWNER, good)).path), ['evals']);
    expect(passing.code).toBe(0);
    expect(passing.out).toContain('2 passed, 0 failed');

    const bad = [...good, { name: 'wrong expectation', input: { topic: 'hi' }, expect: { status: 'finished', values: { result: 'long' } } }];
    const failing = runner(clean((await t.service().export(version.workflowId, null, OWNER, bad)).path), ['evals']);
    expect(failing.code).toBe(1);
    expect(failing.err).toContain('FAIL wrong expectation: state "result" differs');
    expect(runner(clean((await t.service().export(version.workflowId, null, OWNER)).path), ['evals']).code).toBe(1);
  });

  it('exports and imports over HTTP, and the routes are declared', async () => {
    const app = makeApp({ ACC_WORKFLOW_EXPORT_DIR: tempDir('http-exports') });
    const workflows = app.services.workflows;
    const { workflow } = await workflows.create('Over HTTP', PERSONAL, OWNER);
    await workflows.saveDraft(workflow.id, 1, FLOW, { nodes: {} });
    await publishViaStore(workflows, workflow.id, OWNER);
    const exported = await app.json<{ exportId: string; path: string; files: string[] }>(`/api/workflows/${workflow.id}/export`, { method: 'POST', body: {} });
    expect(exported.status).toBe(201);
    expect(exported.body.path.startsWith(app.config.workflowExportDir)).toBe(true);
    const imported = await app.json<{ importId: string; created: { kind: string; id: string }[]; skipped: unknown[]; needs: unknown[] }>('/api/workflow-imports', { method: 'POST', body: { path: exported.body.path, name: 'Copy' } });
    expect(imported.status).toBe(201);
    expect(Array.isArray(imported.body.needs)).toBe(true);
    expect((await app.json<{ workflows: { name: string }[] }>('/api/workflows')).body.workflows.map((w) => w.name)).toContain('Copy');
    expect((await app.json(`/api/workflow-imports/${imported.body.importId}`, { method: 'DELETE' })).status).toBe(200);
    expect((await app.json<{ workflows: { name: string }[] }>('/api/workflows')).body.workflows.map((w) => w.name)).not.toContain('Copy');
    expect((await app.json(`/api/workflows/${workflow.id}/export`, { method: 'POST', body: { versionId: 5 } })).status).toBe(400);
  });
});
