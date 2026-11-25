import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { MODEL_CATEGORIES, type ModelSettings } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { runProcess } from '../../shared/process.ts';
import type { CheckEnv, ModelTarget } from './checks.ts';

export const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');

export function machineProbes(config: Config): Pick<CheckEnv, 'run' | 'get' | 'portFree' | 'freeBytes'> {
  return {
    run: async (command, args) => {
      const r = await runProcess(command, args, { cwd: REPO_ROOT, timeoutMs: config.probeTimeoutMs, outputLimitChars: config.listOutputChars });
      return { found: r.outcome !== 'not-found' && r.outcome !== 'spawn-error', code: r.exitCode, out: `${r.stdout}\n${r.stderr}`.trim() };
    },
    get: async (url) => {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(config.providerProbeTimeoutMs) });
        return { status: res.status, body: await res.text() };
      } catch { return null; }
    },
    portFree: (host, port) => new Promise((resolve) => {
      const server = net.createServer();
      server.once('error', () => resolve(false));
      server.listen(port, host, () => server.close(() => resolve(true)));
    }),
    freeBytes: (dir) => { try { const s = fs.statfsSync(dir); return s.bavail * s.bsize; } catch { return null; } },
  };
}

export const targetOf = (category: ModelTarget['category'], s: ModelSettings): ModelTarget => ({ category, adapter: s.adapter, url: s.url, model: s.model, enabled: s.enabled });

// Without the bridge: the ACC_MODEL_* defaults under what the Models screen saved, read only. A category on a provider
// from the registry is resolved by the bridge alone, so it is left to the bridge's own check.
export function savedModelTargets(config: Config): ModelTarget[] {
  let saved: Partial<Record<string, Partial<ModelSettings>>> = {};
  try { saved = (JSON.parse(fs.readFileSync(path.join(config.dataDir, 'models.json'), 'utf8')) as { settings?: typeof saved }).settings ?? {}; } catch { /* nothing saved yet */ }
  return MODEL_CATEGORIES.map((c) => {
    const s = { ...config.modelServices[c], ...saved[c] };
    return s.providerId ? { ...targetOf(c, s), viaProvider: true } : targetOf(c, s);
  });
}
