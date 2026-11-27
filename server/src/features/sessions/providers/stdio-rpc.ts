import { spawn, type ChildProcess } from 'node:child_process';
import readline from 'node:readline';
import { killProcesses, listDescendants } from '../../../shared/process.ts';

export type Loose = Record<string, unknown>;
export const record = (v: unknown): Loose => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Loose) : {});
export const text = (v: unknown): string => (typeof v === 'string' ? v : '');

export interface StdioLaunch { command: string; args: string[] }

// jsonrpc: send the "jsonrpc": "2.0" member JSON-RPC 2.0 peers require; the Codex app-server leaves it out.
export interface RpcOptions { name: string; tailChars: number; jsonrpc?: boolean; env: NodeJS.ProcessEnv; stopGraceMs: number }

// JSON-RPC over a child's stdio, one message per line.
export class RpcProcess {
  readonly exited: Promise<string>;
  onNotification: (method: string, params: Loose) => void = () => {};
  onRequest: (method: string, params: Loose, id: unknown) => Promise<unknown> = async (method) => { throw new Error(`${method} is not supported`); };
  private readonly child: ChildProcess;
  private readonly pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private readonly jsonrpc: boolean;
  private readonly stopGraceMs: number;
  private nextId = 1;
  private stderrTail = '';
  private gone: string | null = null;

  constructor(launch: StdioLaunch, cwd: string, onStderr: (line: string) => void, options: RpcOptions) {
    this.jsonrpc = options.jsonrpc === true;
    this.stopGraceMs = options.stopGraceMs;
    this.child = spawn(launch.command, launch.args, { cwd, env: options.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let exit!: (why: string) => void;
    this.exited = new Promise((resolve) => { exit = resolve; });
    readline.createInterface({ input: this.child.stdout! }).on('line', (line) => this.receive(line));
    readline.createInterface({ input: this.child.stderr! }).on('line', (line) => { this.stderrTail = `${this.stderrTail}\n${line}`.slice(-options.tailChars); onStderr(line); });
    const fail = (why: string) => {
      this.gone ??= why;
      for (const p of this.pending.values()) p.reject(new Error(why));
      this.pending.clear();
      exit(why);
    };
    this.child.on('error', (e) => fail(`spawn ${launch.command}: ${e.message}`));
    this.child.on('exit', (code) => fail(`${options.name} stopped (exit code ${code}).${this.stderrTail.trim() ? ` ${this.stderrTail.trim().split('\n').at(-1)}` : ''}`));
    this.child.stdin!.on('error', () => {});
  }

  call(method: string, params: unknown, timeoutMs?: number): Promise<Loose> {
    if (this.gone !== null) return Promise.reject(new Error(this.gone));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = timeoutMs ? setTimeout(() => { this.pending.delete(id); reject(new Error(`No answer to ${method} within ${Math.round(timeoutMs / 1000)} s.`)); }, timeoutMs) : undefined;
      this.pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(record(v)); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      this.send({ id, method, params });
    });
  }

  notify(method: string, params?: unknown): void { this.send(params === undefined ? { method } : { method, params }); }

  // The whole tree: the runtime starts MCP servers and commands of its own.
  close(): void {
    this.child.stdin?.end();
    if (this.child.exitCode !== null || !this.child.pid) return;
    void this.stop(this.child.pid);
  }

  // Listed while the child lives, since its children outlive it; SIGTERM first off Windows, then SIGKILL after the grace.
  private async stop(pid: number): Promise<void> {
    const tree = await listDescendants(pid, this.stopGraceMs);
    if (process.platform !== 'win32') {
      this.child.kill('SIGTERM');
      await Promise.race([this.exited, new Promise((resolve) => setTimeout(resolve, this.stopGraceMs).unref())]);
    }
    if (this.child.exitCode === null) await killProcesses([pid, ...tree], this.stopGraceMs);
  }

  private send(message: Loose): void { if (this.child.stdin?.writable) this.child.stdin.write(`${JSON.stringify(this.jsonrpc ? { jsonrpc: '2.0', ...message } : message)}\n`); }

  private receive(line: string): void {
    let msg: Loose;
    try { msg = record(JSON.parse(line)); } catch { return; }
    const method = typeof msg.method === 'string' ? msg.method : null;
    if (msg.id !== undefined && !method) {
      const p = this.pending.get(msg.id as number);
      this.pending.delete(msg.id as number);
      if (msg.error) p?.reject(new Error(text(record(msg.error).message) || JSON.stringify(msg.error)));
      else p?.resolve(msg.result);
      return;
    }
    if (method && msg.id !== undefined) {
      this.onRequest(method, record(msg.params), msg.id)
        .then((result) => this.send({ id: msg.id, result }))
        .catch((e: Error) => this.send({ id: msg.id, error: { code: -32601, message: e.message } }));
      return;
    }
    if (method) { try { this.onNotification(method, record(msg.params)); } catch { /* one unreadable notification must not end the bridge */ } }
  }
}
