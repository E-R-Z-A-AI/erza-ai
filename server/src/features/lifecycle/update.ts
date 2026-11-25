import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { UpdateKind, UpdateProgress, UpdateStep, VersionStatus } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { STARTUP_ENV } from '../../shared/env-file.ts';
import { HttpError } from '../../shared/http.ts';
import { runProcess, type ProcessResult } from '../../shared/process.ts';
import { createBackup } from './backup.ts';
import { logLine, type HelperPlan } from './restart-helper.ts';

export interface UpdateDeps {
  config: Config;
  root: string;
  audit: Audit;
  status: (fresh: boolean) => Promise<VersionStatus>;
  shutdown: (reason: string) => void;
  // Why a restart must wait (sessions running, an approval waiting), or null.
  busy: () => string | null;
  run?: (command: string, args: string[], timeoutMs: number) => Promise<ProcessResult>;
  backup?: () => string;
  // The running server's dump of the embedded database, kept in the backup in place of its live files.
  structured?: () => Promise<Uint8Array | null>;
  helper?: (plan: HelperPlan) => void;
  // The installed app: the shell downloads, checks and installs the release; nothing is built here.
  shell?: { active: () => boolean; refusal: () => string | null; handOver: (backup: string) => Promise<void> };
}

const LABELS: Record<UpdateStep['id'], string> = { backup: 'Back up the data folder', build: 'Build the page', download: 'Download the new version and check its SHA-512 and publisher', check: 'Check that the new code starts', restart: 'Stop and start again' };
const STEPS: Record<UpdateKind, UpdateStep['id'][]> = { update: ['backup', 'build', 'check', 'restart'], restart: ['check', 'restart'] };
const SHELL_STEPS: UpdateStep['id'][] = ['backup', 'download', 'restart'];
const VITE = ['node_modules', 'vite', 'bin', 'vite.js'];
const HELPER = path.join(import.meta.dirname, 'restart-helper.ts');

class StepFailed extends Error {}

const tail = (r: ProcessResult) => {
  if (r.outcome === 'timeout') return 'it did not finish in time';
  if (r.outcome !== 'exited') return r.error ?? r.outcome;
  // The message and the line it points at, not the loader's own stack frames.
  return `${r.stderr}\n${r.stdout}`.trim().split(/\r?\n/).filter((l) => l.trim() && !/^\s+at /.test(l)).slice(-8).join('\n') || `exit code ${r.exitCode}`;
};

// The same steps for the app and the CLI, one run at a time; each step is reported and written to the update log.
export class Updater {
  private readonly deps: UpdateDeps;
  private current: UpdateProgress | null = null;

  constructor(deps: UpdateDeps) { this.deps = deps; }

  progress(): UpdateProgress | null { return this.current; }

  // Refusals come before anything is done, so a refused update changes nothing.
  async begin(kind: UpdateKind, force: boolean): Promise<UpdateProgress> {
    const { config } = this.deps;
    const busy = force ? null : this.deps.busy();
    if (busy) throw new HttpError(busy, 409);
    if (this.current && (this.current.outcome === 'running' || this.current.outcome === 'restarting')) throw new HttpError(`A${this.current.kind === 'update' ? 'n update' : ' restart'} is already under way.`, 409);
    const shell = kind === 'update' && this.deps.shell?.active() ? this.deps.shell : undefined;
    const refusal = shell?.refusal();
    if (refusal) throw new HttpError(refusal, 409);
    const status = kind === 'update' ? await this.deps.status(true) : null;
    if (status?.dependencies === 'changed') throw new HttpError(`package-lock.json differs from what node_modules was installed from. Run npm install in ${this.deps.root} first, then update. ERZA does not install packages for you.`, 409);
    const base = { kind, startedAt: new Date().toISOString(), error: null, logFile: config.updateLog, outputFile: config.updateOutputLog, restartTimeoutMs: config.updateRestartTimeoutMs };
    if (status?.state === 'same') return { ...base, steps: [], outcome: 'nothing' };
    this.current = { ...base, steps: (shell ? SHELL_STEPS : STEPS[kind]).map((id) => ({ id, label: LABELS[id], state: 'waiting', detail: null })), outcome: 'running' };
    this.log(`${kind} started${status ? `: ${status.summary}` : ''}`);
    void (shell ? this.handOver(this.current, shell, force) : this.work(this.current, force));
    return this.current;
  }

  private log(text: string): void {
    fs.mkdirSync(path.dirname(this.deps.config.updateLog), { recursive: true });
    logLine(this.deps.config.updateLog, `[${this.current?.kind ?? 'update'}] ${text}`);
  }

  private run(command: string, args: string[], timeoutMs: number): Promise<ProcessResult> {
    return this.deps.run ? this.deps.run(command, args, timeoutMs)
      : runProcess(command, args, { cwd: this.deps.root, timeoutMs, outputLimitChars: this.deps.config.outputLimitChars });
  }

  private async work(p: UpdateProgress, force: boolean): Promise<void> {
    const { config, root } = this.deps;
    let next: string | null = null;
    const step = (id: UpdateStep['id'], work: () => Promise<string>) => this.step(p, id, work);
    try {
      await step('backup', async () => `Copied to ${this.deps.backup ? this.deps.backup() : createBackup(config, { structured: await this.deps.structured?.() ?? null }).dir}`);
      await step('build', async () => {
        next = fs.mkdtempSync(path.join(os.tmpdir(), 'erza-page-'));
        const r = await this.run(config.nodePath, [path.join(root, ...VITE), 'build', '--config', path.join(root, 'web', 'vite.config.ts'), '--outDir', next, '--emptyOutDir'], config.updateBuildTimeoutMs);
        if (r.outcome !== 'exited' || r.exitCode !== 0) throw new StepFailed(`The page did not build:\n${tail(r)}`);
        return 'Built; it replaces the current page once the new code passes its check.';
      });
      await step('check', async () => {
        const r = await this.run(config.nodePath, [path.join(root, 'server', 'src', 'main.ts'), '--check'], config.updateStartCheckTimeoutMs);
        if (r.outcome !== 'exited' || r.exitCode !== 0) throw new StepFailed(`The new code does not start:\n${tail(r)}`);
        return r.stdout.trim().split(/\r?\n/).at(-1) || 'It starts.';
      });
      await step('restart', async () => {
        const busy = force ? null : this.deps.busy();
        if (busy) throw new StepFailed(`Something started while the update ran, so nothing was restarted. ${busy}`);
        if (next) this.swapPage(next);
        next = null;
        this.helper({
          kind: p.kind, host: config.host, port: config.port, root, main: path.join(root, 'server', 'src', 'main.ts'), execArgv: process.execArgv,
          log: config.updateLog, output: config.updateOutputLog, timeoutMs: config.updateRestartTimeoutMs, pollMs: config.serviceHealthPollMs, git: config.git,
        });
        return `ERZA stops now and starts again in the background. From now on its output goes to ${config.updateOutputLog}.`;
      });
      p.outcome = 'restarting';
      this.deps.audit({ actor: 'person', area: 'lifecycle', action: `${p.kind} restart`, detail: p.steps.map((s) => `${s.label}: ${s.state}`).join('; '), outcome: 'allowed' });
      setTimeout(() => this.deps.shutdown(`${p.kind} requested`), config.serviceHealthPollMs);
    } catch (e) {
      p.outcome = 'failed';
      p.error = (e as Error).message;
      this.log(`FAILED: ${p.error}`);
      this.deps.audit({ actor: 'person', area: 'lifecycle', action: `${p.kind} failed`, detail: p.error, outcome: 'failed' });
      if (next) fs.rmSync(next, { recursive: true, force: true });
    }
  }

  private async step(p: UpdateProgress, id: UpdateStep['id'], work: () => Promise<string>): Promise<void> {
    const s = p.steps.find((x) => x.id === id);
    if (!s) return;
    s.state = 'running';
    this.log(`${s.label}…`);
    try { s.detail = await work(); s.state = 'done'; this.log(`${s.label}: ${s.detail}`); } catch (e) {
      s.state = 'failed';
      s.detail = (e as Error).message;
      throw e;
    }
  }

  // The shell stops this server once the installer is checked; its helper installs, starts and, on failure, puts this version back.
  private async handOver(p: UpdateProgress, shell: NonNullable<UpdateDeps['shell']>, force: boolean): Promise<void> {
    const { config } = this.deps;
    try {
      let backup = '';
      await this.step(p, 'backup', async () => {
        backup = this.deps.backup ? this.deps.backup() : createBackup(config, { structured: await this.deps.structured?.() ?? null }).dir;
        return `Copied to ${backup}`;
      });
      const busy = force ? null : this.deps.busy();
      if (busy) throw new StepFailed(`Something started while the update ran, so nothing was installed. ${busy}`);
      await this.step(p, 'download', async () => { await shell.handOver(backup); return 'Downloaded; its SHA-512 matches the update feed and it is signed by the same publisher as this app.'; });
      await this.step(p, 'restart', async () => `ERZA closes, installs the new version and starts it. If it does not start, the version before comes back, with ${backup}. Every step is written to ${config.updateLog}.`);
      p.outcome = 'restarting';
      this.deps.audit({ actor: 'person', area: 'lifecycle', action: 'update handed to the app', detail: p.steps.map((s) => `${s.label}: ${s.state}`).join('; '), outcome: 'allowed' });
    } catch (e) {
      p.outcome = 'failed';
      p.error = (e as Error).message;
      this.log(`FAILED: ${p.error}`);
      this.deps.audit({ actor: 'person', area: 'lifecycle', action: 'update failed', detail: p.error, outcome: 'failed' });
    }
  }

  // Moved aside first, so a failed move puts the old page back.
  private swapPage(next: string): void {
    const dist = this.deps.config.webDist;
    const old = `${dist}.old-${process.pid}`;
    const had = fs.existsSync(dist);
    if (had) fs.renameSync(dist, old);
    try {
      try { fs.renameSync(next, dist); } catch { fs.cpSync(next, dist, { recursive: true }); fs.rmSync(next, { recursive: true, force: true }); }
    } catch (e) {
      if (had) fs.renameSync(old, dist);
      throw e;
    }
    if (had) fs.rmSync(old, { recursive: true, force: true });
  }

  private helper(plan: HelperPlan): void {
    if (this.deps.helper) return this.deps.helper(plan);
    spawn(this.deps.config.nodePath, [HELPER, JSON.stringify(plan)], { cwd: plan.root, env: STARTUP_ENV, detached: true, stdio: 'ignore', windowsHide: true }).unref();
  }
}
