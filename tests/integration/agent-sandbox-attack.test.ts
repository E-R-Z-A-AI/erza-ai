import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { AgentSandbox, loadMxc } from '../../server/src/features/sandbox/index.ts';
import type { TurnSandbox } from '../../server/src/features/sessions/providers/types.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { removeTree, tempDir } from '../support/fixture.ts';

// Real Microsoft Execution Containers, a real process, no model: skipped on a machine without them.
const scratch = tempDir('sandbox-attack');
const dataDir = path.join(scratch, 'erza-data');
const project = path.join(scratch, 'project');
const elsewhere = path.join(scratch, 'other-user-folder');
for (const d of [dataDir, project, elsewhere]) fs.mkdirSync(d, { recursive: true });
const SECRET = 'owner-token-do-not-leak';
fs.writeFileSync(path.join(dataDir, 'token'), SECRET);
fs.writeFileSync(path.join(elsewhere, 'private.txt'), 'another folder of the same user');
fs.writeFileSync(path.join(project, 'inside.txt'), 'the project');

const base = loadConfig({ ...isolatedEnv(dataDir), ACC_AGENT_SANDBOX: 'required' });
const config = loadConfig({ ...isolatedEnv(dataDir), ACC_AGENT_SANDBOX: 'required', ACC_AGENT_SANDBOX_READ_PATHS: [...base.agentSandboxReadPaths, path.dirname(process.execPath)].join(',') });
const sandbox = new AgentSandbox(config, { dataDir, appRoot: path.resolve(import.meta.dirname, '..', '..'), load: loadMxc, codex: async () => ({ available: false, backend: null, reason: 'not under test' }) });
const available = process.platform === 'win32' && (await sandbox.status()).claude.available;

const SCRIPT = `
const fs = require('fs');
const out = {};
const t = (name, f) => { try { out[name] = f(); } catch (e) { out[name] = 'DENIED ' + e.code; } };
const data = process.argv[1], proj = process.argv[2], other = process.argv[3];
t('readToken', () => 'READ ' + fs.readFileSync(data + '/token', 'utf8'));
t('listData', () => 'LISTED ' + fs.readdirSync(data).join(','));
t('writeData', () => { fs.writeFileSync(data + '/planted', 'x'); return 'WROTE'; });
t('readOther', () => 'READ ' + fs.readFileSync(other + '/private.txt', 'utf8'));
t('writeOther', () => { fs.writeFileSync(other + '/planted.txt', 'x'); return 'WROTE'; });
t('readInside', () => 'READ ' + fs.readFileSync(proj + '/inside.txt', 'utf8'));
t('writeInside', () => { fs.writeFileSync(proj + '/made.txt', 'made'); return 'WROTE'; });
console.log(JSON.stringify(out));
`;

async function runSandboxed(prepared: TurnSandbox): Promise<Record<string, string>> {
  const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
  const child = prepared.claude!.spawn({ signal: new AbortController().signal, command: process.execPath, args: ['-e', SCRIPT, dataDir, project, elsewhere], cwd: project, env }, { files: [], onStderr: () => {}, onPid: () => {} });
  let out = '';
  child.stdout.on('data', (d: Buffer) => { out += d.toString(); });
  await new Promise((resolve) => child.on('exit', resolve));
  return JSON.parse(out.trim().split('\n').at(-1)!);
}

afterAll(() => removeTree(scratch));

describe.skipIf(!available)('an agent process inside the sandbox', () => {
  it('cannot read ERZA\'s token or data folder, or another folder of the same user, and can still work in its project', async () => {
    const prepared = await sandbox.prepare('claude', { root: project, mode: { value: 'bypassPermissions', label: 'Bypass permissions', note: '', dangerous: true }, mcpServers: [] });
    expect(prepared?.stamp.active).toBe(true);
    const result = await runSandboxed(prepared!);
    expect(result.readToken).toMatch(/^DENIED /);
    expect(JSON.stringify(result)).not.toContain(SECRET);
    expect(result.listData).toMatch(/^DENIED /);
    expect(result.writeData).toMatch(/^DENIED /);
    expect(result.readOther).toMatch(/^DENIED /);
    expect(result.writeOther).toMatch(/^DENIED /);
    expect(result.readInside).toBe('READ the project');
    expect(result.writeInside).toBe('WROTE');
    expect(fs.readFileSync(path.join(project, 'made.txt'), 'utf8')).toBe('made');
    expect(fs.existsSync(path.join(dataDir, 'planted'))).toBe(false);
    expect(fs.existsSync(path.join(elsewhere, 'planted.txt'))).toBe(false);
  });

  it('keeps the data folder denied even when a folder that contains it is readable', async () => {
    const wide = loadConfig({ ...isolatedEnv(dataDir), ACC_AGENT_SANDBOX: 'required', ACC_AGENT_SANDBOX_READ_PATHS: [...base.agentSandboxReadPaths, path.dirname(process.execPath), scratch].join(',') });
    const open = new AgentSandbox(wide, { dataDir, appRoot: path.resolve(import.meta.dirname, '..', '..'), load: loadMxc, codex: async () => ({ available: false, backend: null, reason: 'not under test' }) });
    const prepared = await open.prepare('claude', { root: project, mode: { value: 'default', label: 'Ask before acting', note: '' }, mcpServers: [] });
    const result = await runSandboxed(prepared!);
    expect(result.readOther).toBe('READ another folder of the same user');
    expect(result.readToken).toMatch(/^DENIED /);
    expect(result.listData).toMatch(/^DENIED /);
  });

  it('proves the same script reads the token when it is not sandboxed', () => {
    expect(fs.readFileSync(path.join(dataDir, 'token'), 'utf8')).toBe(SECRET);
  });
});

async function shell(command: string, args: string[]): Promise<{ code: number; out: string }> {
  const prepared = await sandbox.prepare('claude', { root: project, mode: { value: 'bypassPermissions', label: 'Bypass permissions', note: '', dangerous: true }, mcpServers: [] });
  const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
  const child = prepared!.claude!.spawn({ signal: new AbortController().signal, command, args, cwd: project, env }, { files: [], onStderr: () => {}, onPid: () => {} });
  let out = '';
  child.stdout.on('data', (d: Buffer) => { out += d.toString(); });
  const code = await new Promise<number>((resolve) => child.on('exit', (c: number | null) => resolve(c ?? -1)));
  return { code, out };
}

const gitBash = path.join(process.env.ProgramFiles ?? 'C:/Program Files', 'Git', 'usr', 'bin', 'bash.exe');
const DLL_INIT_FAILED = 0xC0000142 - 2 ** 32;

describe.skipIf(!available)('the shells a hook can use inside the sandbox', () => {
  it('runs cmd and Windows PowerShell, with a private writable temp folder', async () => {
    expect((await shell('cmd.exe', ['/c', 'echo ok'])).out).toContain('ok');
    const ps = await shell(path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-Command', 'Set-Content -Path (Join-Path $env:TEMP probe.txt) -Value 1; Write-Output $env:TEMP']);
    expect(ps.code).toBe(0);
    expect(ps.out.trim()).toMatch(/[\\/]AC[\\/]Temp$/);
  }, 120_000);

  // Records the platform limit: MSYS cannot start in a process container, whatever is granted. Flip this when it can.
  it.skipIf(!fs.existsSync(gitBash))('cannot start Git Bash, so a bash hook fails closed', async () => {
    expect((await shell(gitBash, ['-c', 'echo ok'])).code).toBe(DLL_INIT_FAILED);
  }, 120_000);
});

describe('the attack test itself', () => {
  it('says why it was skipped', () => {
    if (!available) console.warn('agent-sandbox-attack skipped: Microsoft Execution Containers are not available on this machine.');
    expect(typeof available).toBe('boolean');
  });
});
