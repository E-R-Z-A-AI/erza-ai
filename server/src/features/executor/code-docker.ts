import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { Config } from '../../shared/config.ts';
import { hostEnv, sandboxProblem } from '../../shared/docker.ts';
import { hostEntry } from '../../shared/net-guard/index.ts';
import { redactSecrets } from '../../shared/redact.ts';
import { startEgress, newRunId, ownerLabel, ownerTempDir, type Egress } from './code-egress.ts';
import { EgressPool } from './egress-pool.ts';
import { docker, removeContainer } from './code-docker-cli.ts';
import { hostOf } from './code-grants.ts';
import { checkReadPaths } from './code-read-paths.ts';
import { codeHash, refused, type CodeRunResult, type CodeSandbox, type CodeStepSpec, type ExitReason } from './code-sandbox.ts';
import { bindMount, hardeningArgs } from './sandbox-args.ts';

const WRAPPER = path.resolve(import.meta.dirname, 'code-wrapper.mjs');
const SECRET_NAME = /^[A-Z_][A-Z0-9_]{0,63}$/;
const MEMORY_KILLED = 137;

function scrub(text: string, secrets: Record<string, string>): string {
  let out = text;
  for (const value of Object.values(secrets)) if (value) out = out.split(value).join('••• hidden •••');
  return redactSecrets(out).text;
}

export class DockerCodeSandbox implements CodeSandbox {
  readonly level = 2 as const;
  private readonly config: Config;

  readonly pool: EgressPool;

  constructor(config: Config) {
    this.config = config;
    this.pool = new EgressPool(config);
  }

  close(): Promise<void> { return this.pool.close(); }

  reap(): Promise<void> { return this.pool.reclaim(); }

  async available(): Promise<{ ok: boolean; reason: string | null }> {
    const problem = await sandboxProblem({ ...this.config, executorSandbox: 'docker' });
    return { ok: problem === null, reason: problem };
  }

  async run(step: CodeStepSpec, inputs: unknown, secrets: Record<string, string>, reach?: { privateHosts: readonly string[] }): Promise<CodeRunResult> {
    if (step.language !== 'javascript') return refused(step, `Code steps run JavaScript only: the sandbox has no ${step.language} image and no setting names one, so this is not a matter of pulling an image. Write the step in JavaScript.`);
    const bad = Object.entries(secrets).find(([n, v]) => !SECRET_NAME.test(n) || /[\r\n]/.test(v));
    if (bad) return refused(step, `Secret ${bad[0]} cannot be passed: its name or value is not usable as an environment variable.`);
    const checked = checkReadPaths(this.config, step.grants.readPaths, null);
    if ('refusal' in checked) return refused(step, checked.refusal);
    const readPaths = checked.resolved;
    await this.pool.reclaim();
    const { config } = this;
    const id = newRunId();
    const name = `erza-code-${id}`;
    const dir = ownerTempDir(config, 'code');
    let egress: Egress | null = null;
    const started = Date.now();
    try {
      const mark = `ERZA_RESULT_${id}:`;
      fs.writeFileSync(path.join(dir, 'code.js'), step.code);
      fs.writeFileSync(path.join(dir, 'inputs.json'), JSON.stringify(inputs ?? null));
      fs.copyFileSync(WRAPPER, path.join(dir, 'wrapper.mjs'));
      fs.writeFileSync(path.join(dir, 'secrets.env'), Object.entries(secrets).map(([n, v]) => `${n}=${v}`).join('\n'), { mode: 0o600 });
      const stepDir = config.codeSandboxStepPath;
      const reads = readPaths.map((_, i) => `${config.codeSandboxGrantsPath}/${i}`);
      const hosts = step.grants.egressHosts;
      const privateHosts = (reach?.privateHosts ?? config.egressPrivateHosts).filter((e) => hosts.map(hostOf).includes(hostEntry(e).host));
      egress = hosts.length ? (this.pool.take(hosts, privateHosts) ?? await startEgress(config, id, hosts, privateHosts)) : null;
      const env: Record<string, string> = { HOME: '/tmp', ERZA_READ_PATHS: JSON.stringify(reads) };
      if (egress) Object.assign(env, { HTTP_PROXY: egress.proxyUrl, HTTPS_PROXY: egress.proxyUrl, NODE_USE_ENV_PROXY: '1' });
      const args = [
        'run', '--rm', '--name', name, ...ownerLabel(config),
        ...hardeningArgs({ network: egress?.network ?? 'none', user: config.executorSandboxUser, pidsLimit: step.limits.processes, memory: `${step.limits.memoryMb}m`, cpus: config.executorSandboxCpus, tmpSize: config.executorSandboxTmpSize }),
        '--memory-swap', `${step.limits.memoryMb}m`,
        ...bindMount(dir, stepDir, true),
        ...readPaths.flatMap((p, i) => bindMount(p, reads[i]!, true)),
        ...Object.entries(env).flatMap(([k, v]) => ['--env', `${k}=${v}`]),
        ...(Object.keys(secrets).length ? ['--env-file', path.join(dir, 'secrets.env')] : []),
        config.executorSandboxImage, 'node', `${stepDir}/wrapper.mjs`, stepDir, mark,
      ];
      const ran = await this.exec(args, name, step.limits.wallMs, step.limits.outputBytes);
      const ms = Date.now() - started;
      return this.result(step, ran, mark, secrets, ms);
    } finally {
      await removeContainer(config, name);
      await egress?.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  private exec(args: string[], name: string, wallMs: number, cap: number): Promise<{ code: number | null; out: string; err: string; killed: 'timeout' | 'output-cap' | null }> {
    return new Promise((resolve) => {
      const child = spawn(this.config.executorSandboxDocker, args, { env: hostEnv(this.config), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      let out = '';
      let err = '';
      let bytes = 0;
      let killed: 'timeout' | 'output-cap' | null = null;
      let removing: Promise<unknown> = Promise.resolve();
      const stop = (why: 'timeout' | 'output-cap') => { killed ??= why; removing = docker(this.config, ['rm', '-f', name]); child.kill(); };
      const timer = setTimeout(() => stop('timeout'), wallMs);
      const take = (sink: 'out' | 'err') => (d: Buffer) => {
        bytes += d.length;
        if (sink === 'out') out += d; else err += d;
        if (bytes > cap) stop('output-cap');
      };
      child.stdout.on('data', take('out'));
      child.stderr.on('data', take('err'));
      child.on('error', (e) => { clearTimeout(timer); resolve({ code: null, out, err: err + e.message, killed }); });
      child.on('close', (code) => { clearTimeout(timer); void removing.then(() => resolve({ code, out, err, killed })); });
    });
  }

  private result(step: CodeStepSpec, ran: { code: number | null; out: string; err: string; killed: 'timeout' | 'output-cap' | null }, mark: string, secrets: Record<string, string>, ms: number): CodeRunResult {
    const at = ran.out.lastIndexOf(mark);
    const stdout = at >= 0 ? ran.out.slice(0, at) : ran.out;
    const logs = scrub(`${stdout}${ran.err}`, secrets).slice(0, step.limits.outputBytes);
    const done = (exitReason: ExitReason, outputs: unknown = null, note = ''): CodeRunResult =>
      ({ outputs, logs: note ? `${logs}\n${note}`.trim() : logs, exitReason, usage: { ms, peakMemoryMb: null }, level: 2, codeHash: codeHash(step.code) });
    if (ran.killed) return done(ran.killed);
    if (ran.code === MEMORY_KILLED || /heap out of memory/.test(ran.err)) return done('memory');
    if (ran.code !== 0) return done('error', null, `exit code ${ran.code ?? 'none'}`);
    if (at < 0) return done('error', null, 'The step wrote no result.');
    try {
      const value: unknown = JSON.parse(ran.out.slice(at + mark.length));
      const checked = z.fromJSONSchema(step.outputSchema as never).safeParse(value);
      return checked.success ? done('ok', value) : done('error', null, `The result does not match the output schema: ${checked.error.issues[0]?.message ?? 'invalid'}.`);
    } catch { return done('error', null, 'The result was not valid JSON.'); }
  }
}
