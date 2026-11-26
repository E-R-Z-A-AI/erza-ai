import { EventEmitter } from 'node:events';
import { PassThrough, type Readable, type Writable } from 'node:stream';

export interface MxcRequest { command: string; workingDirectory?: string; environment?: Record<string, string>; inheritDefaultEnvironment?: boolean; [key: string]: unknown }
export interface MxcChild { id: number; standardInput: Writable | null; standardOutput: Readable | null; standardError: Readable | null; wait(): Promise<{ exitCode: number; timedOut: boolean }>; kill(): void; dispose(): void }
export interface MxcModule {
  getPlatformSupport(): { isSupported: boolean; reason?: string; availableMethods?: string[] };
  probe(request: MxcRequest): Promise<{ tier?: string; error?: string; probes?: Record<string, unknown> }>;
  spawn(request: MxcRequest): Promise<MxcChild>;
}

const MXC_MODULE = '@microsoft/mxc-sdk/v1';

export async function loadMxc(): Promise<MxcModule | null> {
  try { return (await import(MXC_MODULE)) as MxcModule; } catch { return null; }
}

// One command line the way CreateProcess parses it back: quotes around a word with spaces, backslashes doubled before a quote.
export function windowsCommandLine(command: string, args: string[]): string {
  const quote = (word: string) => (word !== '' && !/[\s"]/.test(word) ? word : `"${word.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`);
  return [command, ...args].map(quote).join(' ');
}

// The Claude SDK wants its process synchronously; the container starts asynchronously, so the streams are bridged once it is up.
export class SandboxedProcess extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  exitCode: number | null = null;
  killed = false;
  pid: number | undefined;
  private child: MxcChild | null = null;

  constructor(start: Promise<MxcChild>) {
    super();
    start.then((child) => this.attach(child), (error: unknown) => this.fail(error));
  }

  private attach(child: MxcChild): void {
    this.child = child;
    this.pid = child.id || undefined;
    this.emit('spawn');
    if (this.killed) this.stop();
    if (child.standardInput) this.stdin.pipe(child.standardInput);
    child.standardOutput?.pipe(this.stdout);
    child.standardError?.pipe(this.stderr);
    child.wait().then((result) => {
      this.exitCode = result.exitCode;
      this.child = null;
      child.dispose();
      this.emit('exit', result.exitCode, null);
    }, (error: unknown) => this.fail(error));
  }

  private fail(error: unknown): void {
    this.exitCode ??= 1;
    this.emit('error', error instanceof Error ? error : new Error(String(error)));
    this.emit('exit', 1, null);
  }

  // A stop that comes after the container ended (the session's abort fires late) is a no-op: the SDK throws on a disposed
  // process, and an exception thrown from an abort listener would take the whole server down.
  kill(): boolean {
    this.killed = true;
    return this.stop();
  }

  private stop(): boolean {
    if (!this.child || this.exitCode !== null) return false;
    try { this.child.kill(); return true; } catch { return false; }
  }
}
