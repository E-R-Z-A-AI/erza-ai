import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { DESKTOP_SHELL_ENV, type ServerToShell, type ShellToServer } from '../contracts/desktop.ts';
import { redactSecrets } from '../server/src/shared/redact.ts';

// Lines kept for the "could not start" message.
const TAIL_LINES = 20;

// The remembered port first, so phone access, webhooks and the command line keep naming the same one; else ACC_PORT and the ones after it.
export async function choosePort(remembered: number | null, base: number, tries: number, free: (port: number) => Promise<boolean>): Promise<number | null> {
  const candidates = [...new Set([...(remembered ? [remembered] : []), ...Array.from({ length: tries + 1 }, (_, i) => base + i)])];
  for (const port of candidates) if (await free(port)) return port;
  return null;
}

export const portFree = (host: string, port: number): Promise<boolean> => new Promise((resolve) => {
  const server = net.createServer();
  server.once('error', () => resolve(false));
  server.listen(port, host, () => server.close(() => resolve(true)));
});

// The server reads .env and saved settings itself; the shell only says where, which port, and that the window shows the pairing.
export function childEnv(base: NodeJS.ProcessEnv, port: number, envFile: string | null): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base, ACC_PORT: String(port), ACC_NO_OPEN: '1', [DESKTOP_SHELL_ENV]: '1' };
  if (envFile) env.ACC_ENV_FILE = envFile;
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

// Keys and tokens in a line are hidden before it reaches a file.
export function appendLog(file: string, text: string, maxBytes: number | null = null): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (maxBytes !== null) {
    try { if (fs.statSync(file).size >= maxBytes) fs.renameSync(file, `${file}.1`); } catch { /* no file yet */ }
  }
  fs.appendFileSync(file, redactSecrets(text).text);
}

export interface ServerPlan { node: string; main: string; cwd: string; env: NodeJS.ProcessEnv; outputLog: string }
export interface ServerEvents {
  message: (m: ServerToShell) => void;
  exit: (code: number | null, wanted: 'restart' | 'stop' | null) => void;
}

// One server at a time, on the Node.js that ships with the app: process.execPath stays a real Node.js for every child it starts.
export class ServerChild {
  private child: ChildProcess | null = null;
  private wanted: 'restart' | 'stop' | null = null;
  private tail: string[] = [];
  private readonly plan: ServerPlan;
  private readonly on: ServerEvents;

  constructor(plan: ServerPlan, on: ServerEvents) { this.plan = plan; this.on = on; }

  get running(): boolean { return this.child !== null; }

  start(): void {
    this.wanted = null;
    this.tail = [];
    const child = spawn(this.plan.node, [this.plan.main], { cwd: this.plan.cwd, env: this.plan.env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true });
    this.child = child;
    const keep = (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      appendLog(this.plan.outputLog, text);
      this.tail = [...this.tail, ...redactSecrets(text).text.split(/\r?\n/).filter(Boolean)].slice(-TAIL_LINES);
    };
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);
    child.on('message', (m: ServerToShell) => {
      if (m.type === 'restart-wanted') this.wanted = 'restart';
      if (m.type === 'busy') this.wanted = null;
      this.on.message(m);
    });
    child.on('error', (e) => { this.tail.push(e.message); });
    child.on('exit', (code) => {
      this.child = null;
      const wanted = this.wanted;
      if (wanted === 'restart') this.start();
      this.on.exit(code, wanted);
    });
  }

  send(message: ShellToServer): void { this.child?.send(message); }

  // The server answers busy, and the shell asks; force cancels running work.
  stop(force: boolean): void {
    this.wanted = 'stop';
    this.send({ type: 'stop', force });
  }

  kill(): void { this.child?.kill(); }

  lastLines(): string[] { return this.tail; }
}
