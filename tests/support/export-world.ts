import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { WorkflowDefinition, WorkflowPin, WorkflowVersion } from '../../contracts/workflows.ts';
import { ExportService, ExportStore, type ClosureKind, type ClosureSource } from '../../server/src/features/export/index.ts';
import type { ExportDeps } from '../../server/src/features/export/service.ts';
import { fixedSigner, generatePrivatePem } from '../../server/src/features/export/sign/signer.ts';
import { celLanguage, WorkflowStore } from '../../server/src/features/workflows/index.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { tempDir } from './fixture.ts';
import { publishViaStore } from './workflow-manifest.ts';

export const PERSONAL = { kind: 'personal' as const, id: 'owner' };
export const OWNER = 'person:owner';
export const SIGNER = fixedSigner(generatePrivatePem());
export const ExpressionOf = (src: string) => ({ lang: 'cel' as const, src });
export const str = { type: 'string' };

export const withNodes = (extra: WorkflowDefinition['nodes'], state: WorkflowDefinition['state'] = {}): WorkflowDefinition => {
  const chain = [{ id: 'start' }, ...extra, { id: 'end' }];
  return {
    schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state, entry: 'start',
    nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, ...extra, { id: 'end', type: 'flow.end', config: {} }],
    edges: chain.slice(1).map((n, i) => ({ from: chain[i].id, fromPort: 'next', to: n.id, toPort: 'in' })),
  };
};

export const setEvery = (id: string, key: string, src: string) => ({ id, type: 'data.set', config: { key, value: ExpressionOf(src) } });

export function exportWorld(extra: Partial<ExportDeps> = {}) {
  const dataDir = tempDir('export-data');
  const databases = new DatabaseProviders({ dataDir, databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 });
  const workflows = new WorkflowStore({ databases, lang: celLanguage(2_000), nameChars: 120, published: () => {} });
  const store = new ExportStore(databases);
  const audits: { action: string; detail: string }[] = [];
  const service = (content: Record<string, unknown> = {}, over: Partial<ExportDeps> = {}) => {
    const source: ClosureSource = { get: (kind: ClosureKind, id: string) => (`${kind}/${id}` in content ? { content: content[`${kind}/${id}`] } : null) };
    return new ExportService({
      dir: tempDir('export-out'), store, source, audit: (n) => audits.push({ action: n.action, detail: n.detail ?? '' }), signer: SIGNER, nodeImage: '', licenseText: null,
      version: async (wid, vid) => { const { workflow } = await workflows.get(wid); return workflows.version(wid, vid ?? workflow.publishedVersionId!); },
      isPublished: async (wid, vid) => (await workflows.get(wid)).workflow.publishedVersionId === vid,
      private: (v: WorkflowVersion) => [v.workflowId, v.id, v.publishedBy, 'personal:owner', os.homedir(), dataDir],
      ...extra, ...over,
    });
  };
  const publish = async (definition: WorkflowDefinition, pins: WorkflowPin[] = []) => {
    const { workflow } = await workflows.create(`Export ${Math.random()}`, PERSONAL, OWNER);
    await workflows.saveDraft(workflow.id, 1, definition, { nodes: {} });
    return (await publishViaStore(workflows, workflow.id, OWNER, pins)).version;
  };
  return { databases, workflows, store, service, publish, audits, dataDir };
}

export const bareEnv = (extra: Record<string, string> = {}): NodeJS.ProcessEnv => ({ PATH: tempDir('empty-path'), SystemRoot: process.env.SystemRoot ?? '', TEMP: os.tmpdir(), ...extra });
export const clean = (from: string): string => { const to = tempDir('export-clean'); fs.cpSync(from, to, { recursive: true }); return to; };
export const freePort = (): Promise<number> => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); }); });

export function runner(dir: string, args: string[], env: NodeJS.ProcessEnv = bareEnv()) {
  const r = spawnSync(process.execPath, ['runner/standalone/main.ts', ...args], { cwd: dir, env, encoding: 'utf8', timeout: 60_000 });
  const lines = (r.stdout ?? '').trim().split('\n').filter(Boolean);
  let last: Record<string, unknown> = {};
  try { last = JSON.parse(lines[lines.length - 1]); } catch { /* not a run result */ }
  return { code: r.status, out: r.stdout ?? '', err: r.stderr ?? '', last };
}

export interface Serving { child: ChildProcess; url: string; port: number; logs: () => string; stop: () => Promise<void> }

export async function serveRunner(dir: string, env: NodeJS.ProcessEnv, args: string[] = []): Promise<Serving> {
  const port = await freePort();
  const child = spawn(process.execPath, ['runner/standalone/main.ts', 'serve', ...args], { cwd: dir, env: { ...env, RUNNER_PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  child.stderr!.on('data', (d) => { logs += d; });
  child.stdout!.on('data', (d) => { logs += d; });
  await new Promise<void>((resolve, reject) => { child.stdout!.on('data', (d) => String(d).includes('Listening') && resolve()); child.on('exit', () => reject(new Error(`runner exited: ${logs}`))); });
  return { child, port, url: `http://127.0.0.1:${port}`, logs: () => logs, stop: () => new Promise<void>((r) => { if (child.exitCode !== null || child.signalCode !== null) return r(); child.on('exit', () => r()); child.kill(); }) };
}

export interface SeenRequest { auth?: string; system?: string; user?: string; messages: { role: string; content: string }[] }
export interface FakeModel { url: string; seen: SeenRequest[]; reply: (text: string, usage?: { prompt_tokens: number; completion_tokens: number }) => void; answer: (fn: (req: SeenRequest) => string) => void; close: () => void }

export function fakeModel(): Promise<FakeModel> {
  const seen: SeenRequest[] = [];
  let answer = (_: SeenRequest): string => 'hello from the fake';
  let usage = { prompt_tokens: 10, completion_tokens: 5 };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const messages = (JSON.parse(body).messages ?? []) as { role: string; content: string }[];
      const entry = { auth: req.headers.authorization, system: messages.find((m) => m.role === 'system')?.content, user: messages.filter((m) => m.role === 'user').map((m) => m.content).join('\n'), messages };
      seen.push(entry);
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { content: answer(entry) } }], usage }));
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    url: `http://127.0.0.1:${(server.address() as net.AddressInfo).port}/v1`, seen,
    reply: (text, u) => { answer = () => text; if (u) usage = u; }, answer: (fn) => { answer = fn; }, close: () => { server.closeAllConnections(); server.close(); },
  })));
}

export function runnerAsync(dir: string, args: string[], env: NodeJS.ProcessEnv): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['runner/standalone/main.ts', ...args], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('exit', (code) => resolve({ code, out, err }));
  });
}
