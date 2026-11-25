import { spawn } from 'node:child_process';
import os from 'node:os';
import type { ModelSettings } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { resolveExecutable } from '../../shared/executables.ts';
import { isLocal } from '../../shared/place.ts';
import type { ChatService } from './types.ts';

// not-installed / did-not-start: why the Ollama on this computer is not answering, after ERZA tried.
export type ServerProblem = 'not-installed' | 'did-not-start' | null;

export interface WarmupDeps {
  config: Config;
  settings: () => ModelSettings;
  chat: () => ChatService | null;
  log?: (line: string) => void;
  ollama?: () => string | null;
  start?: (executable: string, env: NodeJS.ProcessEnv) => void;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref());

function startServe(executable: string, env: NodeJS.ProcessEnv): void {
  spawn(executable, ['serve'], { cwd: os.tmpdir(), env, detached: true, stdio: 'ignore', windowsHide: true }).on('error', () => {}).unref();
}

// Keeps a local chat model loaded: starts Ollama when it is installed but not running, loads the model at start and on
// change, and lets a request wait for a load in flight instead of timing out on a cold model.
export class ChatWarmup {
  problem: ServerProblem = null;
  private running: Promise<void> | null = null;
  private warmedAt = 0;
  private warmedFor = '';
  private readonly d: WarmupDeps;

  constructor(deps: WarmupDeps) { this.d = deps; }

  start(): Promise<void> {
    if (!this.d.config.modelChatPrewarm) return Promise.resolve();
    this.running ??= this.warm().finally(() => { this.running = null; });
    return this.running;
  }

  // Joins a load in flight, or starts one when the model may have been let go; never waits past maxMs.
  async ready(maxMs: number): Promise<void> {
    const service = this.d.chat();
    if (!this.running && service?.warm && (service.id !== this.warmedFor || Date.now() - this.warmedAt >= this.d.config.modelChatWarmFreshMs)) void this.start().catch(() => {});
    if (this.running && maxMs > 0) await Promise.race([this.running.catch(() => {}), sleep(maxMs)]);
  }

  private async warm(): Promise<void> {
    const s = this.d.settings();
    this.problem = null;
    if (s.adapter === 'ollama' && s.enabled) await this.ensureOllama(s.url);
    const service = this.d.chat();
    if (!service?.warm) return;
    await service.warm();
    this.warmedAt = Date.now();
    this.warmedFor = service.id;
  }

  private async ensureOllama(url: string): Promise<void> {
    const base = url.replace(/\/+$/, '');
    if (!isLocal(base) || await this.answers(base)) return;
    const executable = (this.d.ollama ?? (() => resolveExecutable(this.d.config.ollamaPath, 'ollama')))();
    if (!executable) { this.problem = 'not-installed'; return; }
    const env: NodeJS.ProcessEnv = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => /^OLLAMA_/i.test(k) || this.d.config.agentEnvBase.some((b) => b.toUpperCase() === k.toUpperCase()))), OLLAMA_HOST: new URL(base).host };
    (this.d.start ?? startServe)(executable, env);
    (this.d.log ?? console.log)(`Ollama was not running, so ERZA started it (${executable} serve) for the Chat model.`);
    const until = Date.now() + this.d.config.ollamaStartWaitMs;
    while (Date.now() < until) {
      if (await this.answers(base)) return;
      await sleep(Math.min(500, this.d.config.ollamaStartWaitMs));
    }
    this.problem = 'did-not-start';
  }

  private answers(base: string): Promise<boolean> {
    return fetch(`${base}/api/version`, { signal: AbortSignal.timeout(this.d.config.setupProbeTimeoutMs) }).then((r) => { void r.body?.cancel(); return r.ok; }, () => false);
  }
}
