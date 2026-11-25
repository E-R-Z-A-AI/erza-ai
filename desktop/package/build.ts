// Builds the Windows Setup .exe: the page, the shell, the official node.exe, then electron-builder, signed when a certificate is set.
// Run from the repository root after `npm ci`: npm run desktop:package [-- --version 1.2.3 --channel beta]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { desktopConfig, UPDATE_CHANNELS } from '../../server/src/shared/config/desktop.ts';
import { loadEnvFile } from '../../server/src/shared/env-file.ts';
import { fetchNode } from './fetch-node.ts';
import { writeLicenses } from './licenses.ts';
import { writeFeedEntry } from './release.ts';
import { ownPrograms, signPlan } from './signing.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const bin = (...p: string[]) => path.join(ROOT, 'node_modules', ...p);
const { values: args } = parseArgs({ options: { version: { type: 'string' }, channel: { type: 'string' } } });
const env = { ...process.env };
loadEnvFile(path.join(ROOT, '.env'), env);
const settings = desktopConfig(env);
const version = args.version ?? (JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { version: string }).version;
const channel = args.channel ?? settings.desktopUpdateChannel;
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) { console.error(`--version ${version} is not a version like 1.2.3.`); process.exit(1); }
if (!(UPDATE_CHANNELS as readonly string[]).includes(channel)) { console.error(`--channel must be one of ${UPDATE_CHANNELS.join(', ')}.`); process.exit(1); }

function run(label: string, cmd: string[], extraEnv: Record<string, string> = {}): void {
  console.log(`> ${label}`);
  const r = spawnSync(process.execPath, cmd, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...extraEnv } });
  if (r.status !== 0) { console.error(`${label} failed.`); process.exit(r.status ?? 1); }
}

const sign = signPlan(settings);
for (const w of sign.warnings) console.warn(`WARNING: ${w}`);
const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'desktop', 'electron-builder.json'), 'utf8')) as Record<string, Record<string, unknown>>;
const merged = {
  ...base,
  // The feed address ships with the release; ACC_DESKTOP_UPDATE_URL on the person's computer still wins.
  extraMetadata: { ...base.extraMetadata, version, erza: { updateUrl: settings.desktopUpdateUrl, channel } },
  win: { ...base.win, ...(sign.signtoolOptions ? { signtoolOptions: sign.signtoolOptions, signExts: ownPrograms(version) } : {}) },
};
const config = path.join(ROOT, 'desktop', 'build', 'electron-builder.json');
fs.mkdirSync(path.dirname(config), { recursive: true });
fs.writeFileSync(config, JSON.stringify(merged, null, 2));

run('Build the page', [bin('vite', 'bin', 'vite.js'), 'build', '--config', 'web/vite.config.ts']);
run('Bundle the shell', [bin('vite', 'bin', 'vite.js'), 'build', '--config', 'desktop/vite.config.ts']);
run('Bundle the update helper', [bin('vite', 'bin', 'vite.js'), 'build', '--config', 'desktop/vite.helper.config.ts']);
console.log(`> ${await fetchNode(path.join(ROOT, 'desktop', 'build', 'node'))}`);
console.log(`> LICENSES.txt lists ${writeLicenses(ROOT, path.join(ROOT, 'desktop', 'build', 'LICENSES.txt'))} packages`);
// electron-builder downloads the Electron release it packs from Electron's own GitHub releases and checks its checksum.
run(`Build the installer ${version}${sign.signtoolOptions ? ', signed' : ', UNSIGNED'}`, [bin('electron-builder', 'cli.js'), '--win', 'nsis', '--x64', '--config', config], sign.env);
const installer = path.join(ROOT, 'desktop', 'release', `ERZA-Setup-${version}.exe`);
console.log(`> Update feed entry: ${await writeFeedEntry(installer, version, channel)}`);
for (const w of sign.warnings) console.warn(`WARNING: ${w}`);
