import { fork, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TransformError, type TransformFailure, type TransformLimits } from '../port.ts';

export interface TransformPool {
  run(job: { src: string; input: unknown }, limits: TransformLimits, signal?: AbortSignal): Promise<unknown>;
  close(): Promise<void>;
}
export interface PoolConfig { processes: number; memoryMb: number; queue: number; entry?: string; sandbox?: () => boolean }

export const CHILD_ENTRY = path.join(path.dirname(fileURLToPath(import.meta.url)), 'child.ts');
export const sandboxAvailable = (): boolean => process.allowedNodeEnvironmentFlags.has('--permission');
const REPLY_FAILURES: readonly TransformFailure[] = ['syntax', 'runtime', 'timeout', 'output-size'];
// Node exits with 134 when the heap cap is hit.
const OUT_OF_MEMORY = 134;

interface Slot { child: ChildProcess; busy: boolean }
interface Waiting { start: (slot: Slot) => void; fail: (e: Error) => void }

function packageRoot(name: string): string {
  let dir = path.dirname(fileURLToPath(import.meta.resolve(name)));
  while (!fs.existsSync(path.join(dir, 'package.json'))) dir = path.dirname(dir);
  return fs.realpathSync(dir);
}

// One job per process at a time; a process that runs past the kill time, dies, or answers wrongly is killed and replaced, and the job fails closed.
export function createTransformPool(config: PoolConfig): TransformPool {
  const entry = config.entry ?? CHILD_ENTRY;
  const sandbox = config.sandbox ?? sandboxAvailable;
  const slots: Slot[] = [];
  const waiting: Waiting[] = [];
  let nextId = 1;
  let closed = false;

  const spawn = (): Slot => {
    const library = import.meta.resolve('jsonata');
    const reads = [path.dirname(entry), packageRoot('jsonata')];
    const child = fork(entry, [library], {
      execArgv: [`--max-old-space-size=${config.memoryMb}`, '--permission', ...reads.map((p) => `--allow-fs-read=${p}`)],
      env: {}, serialization: 'json', stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    const slot: Slot = { child, busy: false };
    child.on('error', () => {});
    child.on('exit', () => { const i = slots.indexOf(slot); if (i >= 0) slots.splice(i, 1); });
    slots.push(slot);
    return slot;
  };

  const release = (slot: Slot) => {
    slot.busy = false;
    const next = waiting.shift();
    if (next) { slot.busy = true; next.start(slot); }
  };

  const acquire = (): Promise<Slot> => {
    const idle = slots.find((s) => !s.busy && s.child.connected);
    if (idle) { idle.busy = true; return Promise.resolve(idle); }
    if (slots.length < config.processes) { const s = spawn(); s.busy = true; return Promise.resolve(s); }
    if (waiting.length >= config.queue) return Promise.reject(new TransformError('busy', 'Too many transforms are waiting; try again shortly.'));
    return new Promise((start, fail) => waiting.push({ start, fail }));
  };

  return {
    async run(job, limits, signal) {
      if (closed) throw new TransformError('crashed', 'The transform engine is stopped.');
      if (!sandbox()) throw new TransformError('sandbox', 'This version of Node.js cannot restrict the transform process (it needs --permission, Node.js 22.13 or later), so transforms do not run.');
      const inputText = JSON.stringify(job.input ?? null);
      if (inputText.length > limits.inputBytes) throw new TransformError('input-size', `The transform input is larger than ${limits.inputBytes} bytes.`);
      if (signal?.aborted) throw new TransformError('timeout', 'The transform was stopped.');
      const slot = await acquire();
      const id = nextId++;
      return new Promise((resolve, reject) => {
        let done = false;
        const finish = (fn: () => void, kill = false) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
          slot.child.off('message', onMessage);
          slot.child.off('exit', onExit);
          if (kill) { slot.child.kill('SIGKILL'); const i = slots.indexOf(slot); if (i >= 0) slots.splice(i, 1); const next = waiting.shift(); if (next) acquireFor(next); } else release(slot);
          fn();
        };
        const acquireFor = (w: Waiting) => { const s = spawn(); s.busy = true; w.start(s); };
        const onMessage = (m: unknown) => {
          const r = m as { id?: unknown; ok?: unknown; value?: unknown; failure?: unknown; message?: unknown } | null;
          if (!r || typeof r !== 'object' || r.id !== id) return finish(() => reject(new TransformError('crashed', 'The transform process gave an answer that does not fit; it was replaced.')), true);
          if (r.ok === true && 'value' in r) return finish(() => resolve(r.value));
          if (r.ok === false && REPLY_FAILURES.includes(r.failure as TransformFailure) && typeof r.message === 'string') return finish(() => reject(new TransformError(r.failure as TransformFailure, r.message as string)));
          finish(() => reject(new TransformError('crashed', 'The transform process gave an answer that does not fit; it was replaced.')), true);
        };
        const onExit = (code: number | null) => finish(() => reject(code === OUT_OF_MEMORY ? new TransformError('memory', 'The transform needed more memory than allowed, so it was stopped.') : new TransformError('crashed', 'The transform process stopped before it answered.')), true);
        const onAbort = () => finish(() => reject(new TransformError('timeout', 'The transform was stopped.')), true);
        const timer = setTimeout(() => finish(() => reject(new TransformError('timeout', `The transform ran longer than ${limits.killMs} ms, so its process was killed.`)), true), limits.killMs);
        slot.child.on('message', onMessage);
        slot.child.once('exit', onExit);
        signal?.addEventListener('abort', onAbort);
        try {
          slot.child.send({ id, src: job.src, input: JSON.parse(inputText), options: { timeout: limits.ms, stack: limits.stack, sequence: limits.sequence }, outputBytes: limits.outputBytes }, (e) => { if (e) onExit(null); });
        } catch { onExit(null); }
      });
    },
    async close() {
      closed = true;
      for (const w of waiting.splice(0)) w.fail(new TransformError('crashed', 'The transform engine is stopped.'));
      for (const s of slots.splice(0)) s.child.kill('SIGKILL');
    },
  };
}
