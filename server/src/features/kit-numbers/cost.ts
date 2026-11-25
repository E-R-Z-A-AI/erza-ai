import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import type { SessionCost } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { runProcess } from '../../shared/process.ts';
import { isoDay } from '../../shared/time.ts';

export interface CostReading { at: string; from: string; sessions: SessionCost[]; problem: string | null }

const num = z.preprocess((v) => (v == null ? 0 : Number(v)), z.number()).catch(0);
const rowSchema = z.object({
  agent: z.string().catch('unknown'), period: z.string(), totalCost: num, inputTokens: num, outputTokens: num, cacheReadTokens: num, cacheCreationTokens: num,
  modelsUsed: z.array(z.string()).catch([]), metadata: z.object({ lastActivity: z.string().catch('') }).catch({ lastActivity: '' }),
});
const outputSchema = z.object({ session: z.array(z.unknown()) });

export function parseCcusage(stdout: string): SessionCost[] {
  const parsed = outputSchema.parse(JSON.parse(stdout));
  return parsed.session.flatMap((raw) => {
    const r = rowSchema.safeParse(raw);
    if (!r.success) return [];
    const s = r.data;
    return [{ id: s.period, agent: s.agent, lastActivity: s.metadata.lastActivity, costUsd: s.totalCost, inputTokens: s.inputTokens, outputTokens: s.outputTokens, cacheReadTokens: s.cacheReadTokens, cacheCreationTokens: s.cacheCreationTokens, models: s.modelsUsed }];
  });
}

// Claude Code names a session's folder after its working directory with every other character turned into '-'.
export const claudeFolderOf = (dir: string): string => dir.replace(/[^A-Za-z0-9]/g, '-').toLowerCase();

const norm = (p: string) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
const inside = (dir: string, root: string) => { const r = path.relative(root, dir); return r === '' || (!!r && !r.startsWith('..') && !path.isAbsolute(r)); };

// Which registered project each costed session ran in: Claude Code by the folder its session file sits in, Codex by the
// working directory on its session file's first line. Neither reads any message, token or cost from those files.
export class SessionPlaces {
  private readonly config: Config;

  constructor(config: Config) { this.config = config; }

  assign(sessions: SessionCost[], projects: { id: string; path: string }[]): Map<string, string> {
    const byLength = [...projects].sort((a, b) => b.path.length - a.path.length);
    const claude = this.claudeFolders();
    const found = new Map<string, string>();
    for (const s of sessions) {
      if (s.agent === 'claude') {
        const folder = claude.get(s.id);
        // The longest project path whose folder name the session folder is, or starts with (a subfolder of it).
        const hit = folder && byLength.find((p) => { const own = claudeFolderOf(p.path); return folder === own || folder.startsWith(`${own}-`); });
        if (hit) found.set(s.id, hit.id);
      } else if (s.agent === 'codex') {
        const cwd = this.codexCwd(s.id);
        const hit = cwd && byLength.find((p) => inside(norm(cwd), norm(p.path)));
        if (hit) found.set(s.id, hit.id);
      }
    }
    return found;
  }

  private folders: { at: number; map: Map<string, string> } | null = null;

  // Thousands of folders are read synchronously, so one reading serves for costCacheMs like the ledger it pairs with.
  private claudeFolders(): Map<string, string> {
    if (this.folders && Date.now() - this.folders.at < this.config.costCacheMs) return this.folders.map;
    const map = this.readClaudeFolders();
    this.folders = { at: Date.now(), map };
    return map;
  }

  private readClaudeFolders(): Map<string, string> {
    const map = new Map<string, string>();
    let folders: string[];
    try { folders = fs.readdirSync(this.config.claudeProjectsDir); } catch { return map; }
    for (const folder of folders) {
      let files: string[];
      try { files = fs.readdirSync(path.join(this.config.claudeProjectsDir, folder)); } catch { continue; }
      for (const f of files) if (f.endsWith('.jsonl')) map.set(f.slice(0, -'.jsonl'.length), folder.toLowerCase());
    }
    return map;
  }

  private codexCwd(period: string): string | null {
    if (!/^[\w/.-]+$/.test(period) || period.includes('..')) return null;
    const file = path.join(this.config.codexSessionsDir, `${period}.jsonl`);
    let head: string;
    try {
      const fd = fs.openSync(file, 'r');
      try {
        const buffer = Buffer.alloc(this.config.fileLimitChars);
        head = buffer.subarray(0, fs.readSync(fd, buffer, 0, buffer.length, 0)).toString('utf8');
      } finally { fs.closeSync(fd); }
    } catch { return null; }
    try {
      const first = JSON.parse(head.split('\n')[0]) as { payload?: { cwd?: unknown } };
      return typeof first.payload?.cwd === 'string' ? first.payload.cwd : null;
    } catch { return null; }
  }
}

// ccusage reports cost and tokens per session for Claude Code and Codex; one reading is reused for costCacheMs.
export class CostLedger {
  private readonly config: Config;
  private cached: CostReading | null = null;
  private running: Promise<CostReading> | null = null;

  constructor(config: Config) { this.config = config; }

  read(fresh = false): Promise<CostReading> {
    if (!fresh && this.cached && Date.now() - Date.parse(this.cached.at) < this.config.costCacheMs) return Promise.resolve(this.cached);
    this.running ??= this.run().then((r) => { this.cached = r; return r; }).finally(() => { this.running = null; });
    return this.running;
  }

  private async run(): Promise<CostReading> {
    const from = isoDay(this.config.costDays);
    const at = new Date().toISOString();
    if (!fs.existsSync(this.config.costCli)) return { at, from, sessions: [], problem: `ccusage is not installed at ${this.config.costCli}; run npm install in ERZA's folder or set ACC_COST_CLI.` };
    const args = [this.config.costCli, 'session', '--json', '--since', from.replaceAll('-', ''), ...(this.config.costOffline ? ['--offline'] : [])];
    const run = await runProcess(process.execPath, args, { cwd: os.homedir(), timeoutMs: this.config.costTimeoutMs, outputLimitChars: this.config.costOutputChars, env: { ...process.env, NO_COLOR: '1' } });
    if (run.outcome !== 'exited' || run.exitCode !== 0) return { at, from, sessions: [], problem: `ccusage ${run.outcome === 'exited' ? `exited with ${run.exitCode}` : run.outcome}: ${run.stderr.trim().slice(0, this.config.scheduleSummaryChars)}` };
    if (run.truncated) return { at, from, sessions: [], problem: `ccusage wrote more than ${this.config.costOutputChars} characters; raise ACC_COST_OUTPUT_CHARS or lower ACC_COST_DAYS.` };
    try { return { at, from, sessions: parseCcusage(run.stdout), problem: null }; } catch (error) {
      return { at, from, sessions: [], problem: `ccusage printed something other than its session JSON: ${(error as Error).message}` };
    }
  }
}
