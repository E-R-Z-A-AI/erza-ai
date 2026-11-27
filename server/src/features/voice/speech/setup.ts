import net from 'node:net';
import type { SpeechState, VoiceStatus } from '../../../../../contracts/api.ts';
import type { Audit } from '../../../shared/audit.ts';
import { splitArgs, type Config, type ManagedServiceSpec } from '../../../shared/config.ts';
import { WHISPER_SERVICE } from '../../../shared/config/whisper-model.ts';
import { Supervisor } from '../../lifecycle/index.ts';
import { SpeechFiles, type Extract } from './files.ts';

export interface SpeechModels {
  // False when the person (or the environment) already named a transcription service.
  free(): boolean;
  point(url: string): void;
}

export interface SpeechDeps { config: Config; models: SpeechModels; audit: Audit; fetch?: typeof fetch; extract?: Extract; platform?: boolean; launch?: (files: { exe: string; model: string }, port: number) => { command: string; args: string[] }; log?: (line: string) => void }

export const freePort = (): Promise<number> => new Promise((resolve, reject) => {
  const probe = net.createServer().once('error', reject).listen(0, '127.0.0.1', () => {
    const { port } = probe.address() as net.AddressInfo;
    probe.close(() => resolve(port));
  });
});

// Sets up speech-to-text on this computer when nothing else is: one download after the person agrees, then it starts by itself.
export class SpeechSetup {
  private phase: SpeechState['phase'] = 'none';
  private done = 0;
  private error: string | null = null;
  private running: Supervisor | null = null;
  private readonly files: SpeechFiles;
  private readonly d: Required<Pick<SpeechDeps, 'platform' | 'log'>> & SpeechDeps;

  constructor(deps: SpeechDeps) {
    this.d = { platform: process.platform === 'win32' && process.arch === 'x64', log: (l) => console.log(`[speech] ${l}`), ...deps };
    this.files = new SpeechFiles(deps.config, deps.fetch ?? fetch, deps.extract);
    process.on('exit', () => this.stop());
  }

  private get usable(): boolean { return this.d.config.speechAuto && this.d.platform && !!this.d.config.speechBinUrl && !this.d.config.services.some((s) => s.name === WHISPER_SERVICE); }

  status(): SpeechState {
    const free = this.running !== null || (this.usable && this.d.models.free());
    if (!free) return { phase: 'none', percent: 0, bytes: 0, error: null };
    const bytes = this.files.totalBytes;
    const phase = this.phase === 'none' ? 'offer' : this.phase;
    return { phase, percent: phase === 'downloading' ? Math.min(99, Math.floor((this.done / bytes) * 100)) : phase === 'offer' ? 0 : 100, bytes, error: this.error };
  }

  async begin(): Promise<void> {
    if (!this.usable || !this.d.models.free() || this.phase === 'downloading' || this.phase === 'starting' || this.phase === 'ready') return;
    this.phase = 'downloading'; this.done = 0; this.error = null;
    this.d.audit({ actor: 'person', area: 'models', action: 'speech-to-text download started', detail: `${this.files.totalBytes} bytes`, outcome: 'ok' });
    try {
      await this.files.install((n) => { this.done = n; });
      await this.start();
    } catch (e) {
      this.phase = 'failed'; this.error = (e as Error).message;
      this.d.log(`setup failed: ${this.error}`);
      this.d.audit({ actor: 'person', area: 'models', action: 'speech-to-text download', detail: this.error, outcome: 'failed' });
    }
  }

  // At each app start: only once the person has agreed before, which is what the files on disk say.
  async resume(): Promise<void> {
    if (!this.usable || !this.d.models.free() || !(await this.files.installed())) return;
    try { await this.start(); } catch (e) { this.phase = 'failed'; this.error = (e as Error).message; this.d.log(`could not start: ${this.error}`); }
  }

  stop(): void { this.running?.stop(); }

  private async start(): Promise<void> {
    this.phase = 'starting';
    const { config } = this.d;
    const port = await freePort();
    const url = `http://127.0.0.1:${port}`;
    const launch = this.d.launch ?? ((f, n) => ({ command: f.exe, args: ['-m', f.model, '--host', '127.0.0.1', '--port', String(n), ...splitArgs(config.speechArgs)] }));
    const spec: ManagedServiceSpec = { name: WHISPER_SERVICE, ...launch({ exe: this.files.exe, model: this.files.model }, port), cwd: null, healthUrl: url };
    const supervisor = new Supervisor([spec], { startTimeoutMs: config.serviceStartTimeoutMs, pollMs: config.serviceHealthPollMs, backoffMs: config.serviceBackoffMs, backoffMaxMs: config.serviceBackoffMaxMs, restartLimit: config.serviceRestartLimit, minUptimeMs: config.serviceMinUptimeMs }, this.d.log);
    this.running = supervisor;
    config.services.push(spec);
    this.d.models.point(url);
    await supervisor.start();
    this.phase = 'ready';
  }
}
