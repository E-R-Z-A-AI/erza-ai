import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { isolatedEnv } from './app.ts';
import { pairedCookie, trackStartup } from './pairing.ts';

const CHECKOUT = path.join(import.meta.dirname, '..', '..');

export interface ServerProcess {
  dataDir: string;
  port: number;
  pid: number;
  output: () => string;
  exited: Promise<number | null>;
  api: <T = Record<string, any>>(route: string, init?: { method?: string; body?: unknown }) => Promise<{ status: number; body: T }>;
  ready: () => Promise<void>;
  kill: () => Promise<void>;
  stop: () => Promise<void>;
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => { const { port } = probe.address() as net.AddressInfo; probe.close(() => resolve(port)); });
  });
}

// The real server as its own process on a given data folder; nothing of this machine's runtimes, services or models is reachable.
// checkout: another working copy of ERZA to run, as an older version would have written the data.
export async function launchServer(dataDir: string, env: Record<string, string> = {}, readyMs = 60_000, checkout = CHECKOUT): Promise<ServerProcess> {
  const port = await freePort();
  const nowhere = path.join(dataDir, 'absent');
  const full: Record<string, string> = {
    ...(process.env as Record<string, string>), ...isolatedEnv(dataDir), ACC_PORT: String(port), ACC_NO_OPEN: '1', ACC_ENV_FILE: path.join(nowhere, '.env'),
    ACC_CODEX_PATH: path.join(nowhere, 'codex'), ACC_GEMINI: 'off', ACC_GROK: 'off', ACC_AGY: 'off', ACC_SERVICES: '',
    ACC_MODEL_EMBEDDINGS_ADAPTER: '', ACC_MODEL_TRANSCRIPTION_ADAPTER: '', ACC_MODEL_OCR_ADAPTER: '', ACC_MODEL_CHAT_ADAPTER: '',
    ACC_UPDATE_CHECK_MS: '86400000', ...env,
  };
  const child: ChildProcess = spawn(process.execPath, [path.join(checkout, 'server', 'src', 'main.ts')], { cwd: checkout, env: full, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let out = '';
  child.stdout?.on('data', (d) => { out += d; });
  child.stderr?.on('data', (d) => { out += d; });
  let done = false;
  const exited = new Promise<number | null>((resolve) => child.once('exit', (code) => { done = true; resolve(code); }));
  const tokenFile = path.join(dataDir, 'token');
  const headers = (): Record<string, string> => (fs.existsSync(tokenFile) ? { 'x-acc-token': fs.readFileSync(tokenFile, 'utf8') } : {});
  // Writes go the way the page's do: the cookie from the server's own pairing link, and this origin.
  const origin = `http://127.0.0.1:${port}`;
  trackStartup(origin, () => out);
  const api: ServerProcess['api'] = async (route, init = {}) => {
    const send = async (session: string) => fetch(`${origin}${route}`, {
      method: init.method ?? 'GET',
      headers: { cookie: session, origin, ...(init.body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    const { name, value } = await pairedCookie(origin);
    const response = await send(`${name}=${value}`);
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : {}) as never };
  };
  const kill = async () => {
    if (done) return;
    if (process.platform === 'win32') { try { execFileSync('taskkill', ['/F', '/T', '/PID', String(child.pid)], { stdio: 'ignore' }); } catch { /* already gone */ } } else child.kill('SIGKILL');
    await exited;
  };
  const stop = async () => {
    if (done) return;
    try { await api('/api/lifecycle/stop', { method: 'POST', body: {} }); } catch { /* the hard stop below ends it */ }
    await Promise.race([exited, new Promise((r) => setTimeout(r, 15_000))]);
    await kill();
  };
  const ready = async () => {
    const until = Date.now() + readyMs;
    for (;;) {
      if (done) throw new Error(`the server exited at start:\n${out}`);
      try { if ((await fetch(`http://127.0.0.1:${port}/api/health`, { headers: headers() })).status < 500) return; } catch { /* not listening yet */ }
      if (Date.now() > until) { await kill(); throw new Error(`the server did not start:\n${out}`); }
      await new Promise((r) => setTimeout(r, 150));
    }
  };
  return { dataDir, port, pid: child.pid as number, output: () => out, exited, api, ready, kill, stop };
}

export async function startServer(dataDir: string, env: Record<string, string> = {}, readyMs = 60_000, checkout = CHECKOUT): Promise<ServerProcess> {
  const server = await launchServer(dataDir, env, readyMs, checkout);
  await server.ready();
  return server;
}
