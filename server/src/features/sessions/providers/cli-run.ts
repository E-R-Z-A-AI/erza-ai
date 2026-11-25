import { spawn } from 'node:child_process';
import readline from 'node:readline';
import type { SessionEventBody } from '../../../../../contracts/api.ts';
import { killTree } from '../../../shared/process.ts';
import { clip } from '../events.ts';
import { record, type Loose } from './stdio-rpc.ts';
import type { TurnContext } from './types.ts';

export interface CliProcess { command: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv; stdin?: string }
export type LineParser = (line: Loose) => SessionEventBody[];

const STDERR_TAIL = 2_000;

// One headless turn: a process that prints one JSON event per line and exits. It has no way to ask, so what it may do is fixed by its arguments.
export function runCliProcess(ctx: Pick<TurnContext, 'signal' | 'emit'>, run: CliProcess, parse: LineParser, name: string, outputChars: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(run.command, run.args, { cwd: run.cwd, env: run.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' });
    let tail = '';
    let finished = false;
    const stop = () => { if (child.pid) killTree(child.pid); };
    ctx.signal.addEventListener('abort', stop, { once: true });
    if (ctx.signal.aborted) stop();
    child.stdin.on('error', () => {});
    child.stdin.end(run.stdin ?? '');
    readline.createInterface({ input: child.stderr }).on('line', (line) => { tail = `${tail}\n${line}`.slice(-STDERR_TAIL); });
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      if (!line.trim()) return;
      let parsed: unknown;
      try { parsed = JSON.parse(line); } catch { ctx.emit({ kind: 'log', text: clip(line, outputChars) }); return; }
      try {
        for (const event of parse(record(parsed))) {
          if (event.kind === 'result') finished = true;
          ctx.emit(event);
        }
      } catch (e) { ctx.emit({ kind: 'log', text: clip(`${name} sent a line ERZA could not read: ${(e as Error).message}`, outputChars) }); }
    });
    child.on('error', (e) => { ctx.signal.removeEventListener('abort', stop); reject(new Error(`${name} could not be started: ${e.message}`)); });
    child.on('close', (code) => {
      ctx.signal.removeEventListener('abort', stop);
      if (ctx.signal.aborted || finished) return resolve();
      const why = tail.trim().split('\n').at(-1) ?? '';
      ctx.emit({ kind: 'result', ok: code === 0, subtype: 'exited', ...(code === 0 ? {} : { text: `${name} stopped (exit code ${code})${why ? `: ${clip(why, outputChars)}` : ''}.` }) });
      resolve();
    });
  });
}
