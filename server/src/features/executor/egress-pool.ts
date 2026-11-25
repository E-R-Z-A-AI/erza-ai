import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Config } from '../../shared/config.ts';
import { docker } from './code-docker-cli.ts';
import { bindMount } from './sandbox-args.ts';
import { bootEgress, codeOwner, newRunId, OWNER_LABEL, ownerTempDir, removeEgress, type Egress, type EgressNames } from './code-egress.ts';

const LABEL = 'erza.code-pool';
const ALLOW_FILE = 'hosts';
const PRIVATE_FILE = 'private';

interface Unit { egress: Egress; names: EgressNames; dir: string; timer?: NodeJS.Timeout }

// Keeps proxy+network pairs started with no hosts. A pair is claimed by exactly one run (hosts are written at claim time) and then destroyed, never reused.
export class EgressPool {
  private readonly config: Config;
  private readonly owner: string;
  private idle: Unit[] = [];
  private filling = 0;
  private readonly dying = new Set<Promise<void>>();
  private closed = false;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(config: Config) {
    this.config = config;
    this.owner = codeOwner(config);
  }

  private started = false;
  private swept: Promise<void> | null = null;

  get enabled(): boolean { return this.config.codeSandboxPoolSize > 0; }

  // Sweeps what a crashed ERZA left behind (the data-folder lock means no live twin), then fills. Started by the first code step that asks for hosts, so no idle container exists for someone who never runs one.
  start(): void {
    if (!this.enabled || this.started) return;
    this.started = true;
    this.chain = this.chain.then(() => this.sweepOnce()).then(() => this.refill());
  }

  // Before a process's first code step of any kind, so a crashed ERZA's leftovers are gone and nothing of this process's own is swept.
  reclaim(): Promise<void> { return this.sweepOnce(); }

  private sweepOnce(): Promise<void> { return (this.swept ??= this.sweep()); }

  settled(): Promise<unknown> { return this.chain.then(() => this.swept).then(() => this.waitFilling()).then(() => Promise.all(this.dying)); }

  take(hosts: string[], privateHosts: string[]): Egress | null {
    this.start();
    const unit = this.idle.shift();
    if (!unit) { if (this.enabled && !this.closed) this.refillSoon(); return null; }
    clearTimeout(unit.timer);
    fs.writeFileSync(path.join(unit.dir, ALLOW_FILE), hosts.join('\n'), { mode: 0o644 });
    fs.writeFileSync(path.join(unit.dir, PRIVATE_FILE), privateHosts.join('\n'), { mode: 0o644 });
    this.refillSoon();
    return { ...unit.egress, stop: async () => this.retire(unit) };
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.settled();
    await Promise.all(this.idle.splice(0).map((u) => this.destroy(u)));
  }

  private refillSoon(): void { this.chain = this.chain.then(() => this.refill()); }

  private async waitFilling(): Promise<void> { while (this.filling > 0) await new Promise((r) => setTimeout(r, 50)); }

  private async refill(): Promise<void> {
    const missing = this.config.codeSandboxPoolSize - this.idle.length - this.filling;
    if (this.closed || missing <= 0) return;
    this.filling += missing;
    await Promise.all(Array.from({ length: missing }, async () => {
      try { this.add(await this.boot()); } catch { /* the next take tries again */ } finally { this.filling--; }
    }));
  }

  private async boot(): Promise<Unit> {
    const id = newRunId();
    const dir = ownerTempDir(this.config, 'egress');
    fs.chmodSync(dir, 0o755);
    const names = { network: `erza-pool-net-${id}`, proxy: `erza-pool-proxy-${id}` };
    try {
      const egress = await bootEgress(this.config, names, {
        labels: ['--label', `${LABEL}=${this.owner}`],
        runArgs: ['--env', `PROXY_ALLOW_FILE=/allow/${ALLOW_FILE}`, '--env', `PROXY_PRIVATE_FILE=/allow/${PRIVATE_FILE}`, ...bindMount(dir, '/allow', true)],
      });
      return { egress, names, dir };
    } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw e; }
  }

  private add(unit: Unit): void {
    if (this.closed) { this.retire(unit); return; }
    unit.timer = setTimeout(() => { this.idle = this.idle.filter((u) => u !== unit); void this.destroy(unit); }, this.config.codeSandboxPoolIdleMs);
    unit.timer.unref();
    this.idle.push(unit);
  }

  // Off the run's critical path; close() and settled() wait for it, and a crash leaves it to the next start's sweep.
  private retire(unit: Unit): void {
    const gone = this.destroy(unit).finally(() => this.dying.delete(gone));
    this.dying.add(gone);
  }

  private async destroy(unit: Unit): Promise<void> {
    clearTimeout(unit.timer);
    await removeEgress(this.config, unit.names);
    fs.rmSync(unit.dir, { recursive: true, force: true });
  }

  private async sweep(): Promise<void> {
    const filter = ['--filter', `label=${OWNER_LABEL}=${this.owner}`];
    const proxies = (await docker(this.config, ['ps', '-aq', ...filter])).out.split(/\s+/).filter(Boolean);
    if (proxies.length) await docker(this.config, ['rm', '-f', ...proxies]);
    const nets = (await docker(this.config, ['network', 'ls', '-q', ...filter])).out.split(/\s+/).filter(Boolean);
    if (nets.length) await docker(this.config, ['network', 'rm', ...nets]);
    for (const dir of fs.readdirSync(os.tmpdir()).filter((d) => d.startsWith(`erza-code-${this.owner}-`) || d.startsWith(`erza-egress-${this.owner}-`))) fs.rmSync(path.join(os.tmpdir(), dir), { recursive: true, force: true });
  }
}
