import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DownloadOffer } from '../../../../contracts/api.ts';

// The agent programs the installer leaves out; setup fetches the copy the SDK expects, at the version the lockfile pins.
export const RUNTIME_PACKAGES: Record<string, string> = { claude: '@anthropic-ai/claude-agent-sdk-win32-x64', codex: '@openai/codex-win32-x64' };
const REGISTRY = 'https://registry.npmjs.org/';

interface Locked { version?: string; resolved?: string; integrity?: string }

// Only a package the lockfile pins, from the npm registry, with a sha512 to check it against.
export function downloadOffer(root: string, id: string): DownloadOffer | null {
  if (process.platform !== 'win32' || !Object.hasOwn(RUNTIME_PACKAGES, id)) return null;
  const name = RUNTIME_PACKAGES[id];
  let locked: Locked | undefined;
  try { locked = (JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8')) as { packages?: Record<string, Locked> }).packages?.[`node_modules/${name}`]; } catch { return null; }
  if (!locked?.version || !locked.resolved?.startsWith(REGISTRY) || !locked.integrity?.startsWith('sha512-')) return null;
  return { package: name, version: locked.version, url: locked.resolved, integrity: locked.integrity, target: path.join(root, 'node_modules', ...name.split('/')) };
}

export const integrityOf = (bytes: Uint8Array): string => `sha512-${createHash('sha512').update(bytes).digest('base64')}`;

export interface FetchDeps { fetch: typeof fetch; timeoutMs: number; untar: (archive: string, into: string) => void }

// Windows' own tar.exe; it refuses paths that climb out of the folder.
export function systemUntar(archive: string, into: string): void {
  const tar = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
  const r = spawnSync(tar, ['-xzf', archive, '-C', into], { windowsHide: true, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`The package could not be unpacked: ${(r.stderr || r.error?.message || '').trim()}`);
}

// Checked before anything is written where the SDK looks; a failed step leaves no half copy behind.
export async function fetchRuntime(offer: DownloadOffer, deps: FetchDeps): Promise<void> {
  if (fs.existsSync(offer.target)) return;
  const res = await deps.fetch(offer.url, { signal: AbortSignal.timeout(deps.timeoutMs) });
  if (!res.ok) throw new Error(`${new URL(offer.url).host} answered ${res.status}.`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const got = integrityOf(bytes);
  if (got !== offer.integrity) throw new Error(`The download does not match the checksum ERZA pins (${offer.integrity.slice(0, 20)}…); nothing was installed.`);
  const stage = `${offer.target}.download-${process.pid}`;
  fs.rmSync(stage, { recursive: true, force: true });
  try {
    fs.mkdirSync(stage, { recursive: true });
    const archive = path.join(stage, 'package.tgz');
    fs.writeFileSync(archive, bytes);
    deps.untar(archive, stage);
    const unpacked = path.join(stage, 'package');
    if (!fs.existsSync(path.join(unpacked, 'package.json'))) throw new Error('The package has no package.json.');
    fs.renameSync(unpacked, offer.target);
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}
