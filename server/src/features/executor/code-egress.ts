import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Config } from '../../shared/config.ts';
import { bindMount } from './sandbox-args.ts';
import { docker } from './code-docker-cli.ts';

export interface Egress { network: string; proxyUrl: string; stop(): Promise<void> }

export interface EgressNames { network: string; proxy: string }
export interface EgressExtras { runArgs: string[]; labels: string[] }

const PROXY_SCRIPT = path.resolve(import.meta.dirname, 'egress-proxy.mjs');

export const newRunId = () => randomBytes(6).toString('hex');

export const OWNER_LABEL = 'erza.code';
export const codeOwner = (config: Config): string => createHash('sha256').update(config.dataDir).digest('hex').slice(0, 12);
export const ownerTempDir = (config: Config, kind: 'code' | 'egress'): string => fs.mkdtempSync(path.join(os.tmpdir(), `erza-${kind}-${codeOwner(config)}-`));
export const ownerLabel = (config: Config): string[] => ['--label', `${OWNER_LABEL}=${codeOwner(config)}`];

export async function removeEgress(config: Config, { network, proxy }: EgressNames): Promise<void> {
  await docker(config, ['rm', '-f', proxy]);
  await docker(config, ['network', 'rm', network]);
}

// An internal network has no route out; the only way off it is the proxy, which carries only granted hosts.
export async function bootEgress(config: Config, names: EgressNames, extras: EgressExtras): Promise<Egress> {
  const { network, proxy } = names;
  const stop = () => removeEgress(config, names);
  try {
    const net = await docker(config, ['network', 'create', '--internal', ...ownerLabel(config), ...extras.labels, network]);
    if (net.code !== 0) throw new Error(`could not create the sandbox network: ${net.out.trim()}`);
    const port = String(config.codeSandboxProxyPort);
    const up = await docker(config, [
      'run', '-d', '--name', proxy, '--network', 'bridge', ...ownerLabel(config), ...extras.labels,
      '--user', config.executorSandboxUser, '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--read-only',
      '--pids-limit', String(config.executorSandboxPidsLimit), '--memory', config.executorSandboxMemory, '--add-host', 'host.docker.internal:host-gateway',
      '--env', `PROXY_PORT=${port}`, '--env', `PROXY_REFUSED_PORTS=${[config.port, config.runnerAdminPort].join(',')}`,
      ...extras.runArgs,
      ...bindMount(PROXY_SCRIPT, '/proxy/egress-proxy.mjs', true),
      config.codeSandboxProxyImage, 'node', '/proxy/egress-proxy.mjs',
    ]);
    if (up.code !== 0) throw new Error(`could not start the egress proxy: ${up.out.trim()}`);
    const joined = await docker(config, ['network', 'connect', network, proxy]);
    if (joined.code !== 0) throw new Error(`could not join the proxy to the sandbox network: ${joined.out.trim()}`);
    const deadline = Date.now() + config.codeSandboxStartTimeoutMs;
    for (;;) {
      if ((await docker(config, ['logs', proxy])).out.includes('ready')) break;
      if (Date.now() > deadline) throw new Error('the egress proxy did not become ready in time');
      await new Promise((r) => setTimeout(r, 100));
    }
    return { network, proxyUrl: `http://${proxy}:${port}`, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

export function startEgress(config: Config, id: string, hosts: string[], privateHosts: string[]): Promise<Egress> {
  return bootEgress(config, { network: `erza-code-net-${id}`, proxy: `erza-code-proxy-${id}` }, { runArgs: ['--env', `PROXY_ALLOW=${hosts.join(',')}`, '--env', `PROXY_PRIVATE=${privateHosts.join(',')}`], labels: [] });
}
