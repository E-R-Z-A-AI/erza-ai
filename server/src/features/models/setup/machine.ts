import { execFile } from 'node:child_process';
import os from 'node:os';
import type { SetupMachine } from '../../../../../contracts/api.ts';
import type { Config } from '../../../shared/config.ts';

const GB = 1024 ** 3;

// NVIDIA's own tool reports name and memory on Windows and Linux; Apple Silicon shares one memory with the processor.
function nvidia(config: Config): Promise<SetupMachine['gpu']> {
  return new Promise((resolve) => {
    execFile(config.setupGpuCommand, ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'], { timeout: config.setupProbeTimeoutMs, windowsHide: true }, (error, out) => {
      const [name, mib] = String(out).split(/\r?\n/)[0]?.split(',').map((x) => x.trim()) ?? [];
      resolve(error || !name || !Number(mib) ? null : { name, vramGb: Math.round((Number(mib) / 1024) * 10) / 10 });
    });
  });
}

export async function detectMachine(config: Config): Promise<SetupMachine> {
  const unifiedMemory = process.platform === 'darwin' && process.arch === 'arm64';
  return { ramGb: Math.round((os.totalmem() / GB) * 10) / 10, cpus: os.cpus().length, gpu: unifiedMemory ? null : await nvidia(config), unifiedMemory, platform: process.platform };
}
