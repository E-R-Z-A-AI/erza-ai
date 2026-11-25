import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runProcess } from '../../../shared/process.ts';
import { ParseRefused, type ParseFailure, type ParseJob, type ParseResult } from './types.ts';

export interface ParseHost { parse(job: ParseJob, signal: AbortSignal): Promise<ParseResult> }
export interface ParseHostLimits { timeoutMs: number; memoryMb: number; outputChars: number }

const here = path.dirname(fileURLToPath(import.meta.url));
const shared = path.resolve(here, '..', '..', '..', 'shared');
export const JOB_ENTRY = path.join(here, 'job.ts');

const PACKAGES = ['unpdf', 'htmlparser2', 'domhandler', 'domelementtype', 'domutils', 'entities', 'dom-serializer'];
const LIBRARIES = JSON.stringify({ unpdf: import.meta.resolve('unpdf'), htmlparser2: import.meta.resolve('htmlparser2') });
const packageRoot = (name: string) => { let dir = path.dirname(fileURLToPath(import.meta.resolve(name))); while (!fs.existsSync(path.join(dir, 'package.json'))) dir = path.dirname(dir); return fs.realpathSync(dir); };

// The code the child loads, and nothing else: its own folder, the shared files it imports and the readers' packages.
function codePaths(): string[] {
  return [here, ...['zip.ts', 'redact.ts', 'office-xml.ts', 'pdf-text.ts'].map((f) => path.join(shared, f)), ...PACKAGES.map(packageRoot)];
}

export const sandboxAvailable = (): boolean => process.allowedNodeEnvironmentFlags.has('--permission');

const FAILURES: readonly ParseFailure[] = ['timeout', 'memory', 'unreadable', 'encrypted', 'too-large-expanded', 'unsupported', 'sandbox'];

function replyOf(stdout: string): ParseResult {
  const unreadable = new ParseRefused('unreadable', 'The file reader gave no usable answer.');
  let reply: unknown;
  try { reply = JSON.parse(stdout.trim().split('\n').at(-1) ?? ''); } catch { throw unreadable; }
  if (!reply || typeof reply !== 'object') throw unreadable;
  const r = reply as { ok?: unknown; result?: Partial<ParseResult>; why?: unknown; message?: unknown };
  if (r.ok === false && FAILURES.includes(r.why as ParseFailure) && typeof r.message === 'string') throw new ParseRefused(r.why as ParseFailure, r.message);
  const x = r.result;
  if (r.ok !== true || !x || typeof x.text !== 'string' || typeof x.truncated !== 'boolean' || typeof x.redacted !== 'number' || !(x.pages === null || typeof x.pages === 'number')) throw unreadable;
  return { text: x.text, pages: x.pages, truncated: x.truncated, redacted: x.redacted, ...(x.json === undefined ? {} : { json: x.json }), ...(x.scanned === true ? { scanned: true as const } : {}) };
}

// Hostile files are parsed in a child process: no environment, a heap cap, a hard timeout and reads limited to the job and the reader's code.
// Without the permission model there is no sandbox, and the file is refused rather than read without one.
export class ChildParseHost implements ParseHost {
  private readonly limits: ParseHostLimits;
  private readonly entry: string;
  private readonly sandbox: () => boolean;

  constructor(limits: ParseHostLimits, opts: { entry?: string; sandbox?: () => boolean } = {}) {
    this.limits = limits;
    this.entry = opts.entry ?? JOB_ENTRY;
    this.sandbox = opts.sandbox ?? sandboxAvailable;
  }

  async parse(job: ParseJob, signal: AbortSignal): Promise<ParseResult> {
    if (!this.sandbox()) throw new ParseRefused('sandbox', 'This version of Node.js cannot restrict what the file reader may open (it needs --permission, Node.js 22.13 or later), so files from outside are not read.');
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'erza-parse-'));
    try {
      const reads = [...codePaths(), path.dirname(this.entry), fs.realpathSync(job.path)];
      const args = [`--max-old-space-size=${this.limits.memoryMb}`, '--permission', ...reads.map((p) => `--allow-fs-read=${p}`), this.entry, JSON.stringify(job), LIBRARIES];
      const r = await runProcess(process.execPath, args, { cwd, env: {}, timeoutMs: this.limits.timeoutMs, signal, outputLimitChars: this.limits.outputChars });
      if (r.outcome === 'timeout') throw new ParseRefused('timeout', `Reading the file took longer than ${this.limits.timeoutMs} ms, so it was stopped.`);
      if (r.outcome === 'cancelled') throw new ParseRefused('timeout', 'Reading the file was stopped.');
      if (r.outcome !== 'exited') throw new ParseRefused('unreadable', 'The file reader could not be started.');
      if (/heap out of memory|Allocation failed/i.test(r.stderr)) throw new ParseRefused('memory', `Reading the file needed more than ${this.limits.memoryMb} MB, so it was stopped.`);
      if (r.exitCode !== 0 || r.truncated) throw new ParseRefused('unreadable', 'The file reader stopped without an answer.');
      return replyOf(r.stdout);
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  }
}
