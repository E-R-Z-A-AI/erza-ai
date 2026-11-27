import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterAll, describe, expect, it } from 'vitest';
import type { ProviderMode, RuntimeSandbox } from '../../contracts/api.ts';
import { decide, gateMode, SandboxRefusal } from '../../server/src/features/sandbox/decision.ts';
import { SandboxedProcess, windowsCommandLine, type MxcChild, type MxcModule, type MxcRequest } from '../../server/src/features/sandbox/mxc-process.ts';
import { codexProfile, mcpReadPaths, mxcFilesystem, mxcNetwork, sandboxDenyPaths } from '../../server/src/features/sandbox/policy.ts';
import { AgentSandbox } from '../../server/src/features/sandbox/service.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { removeTree, tempDir } from '../support/fixture.ts';

const there: RuntimeSandbox = { available: true, backend: 'mxc', reason: '' };
const gone: RuntimeSandbox = { available: false, backend: null, reason: 'This Windows build has no process container.' };
const slashed = (p: string) => p.replace(/\\/g, '/');
const plain: ProviderMode = { value: 'default', label: 'Ask before acting', note: '' };
const bypass: ProviderMode = { value: 'bypassPermissions', label: 'Bypass permissions', note: '', dangerous: true };
const full: ProviderMode = { value: 'danger-full-access', label: 'Full access, no approvals', note: '', dangerous: true, unsandboxed: true };
const never: ProviderMode = { value: 'sandboxed', label: 'Sandboxed, no approvals', note: '', needsSandbox: true };

describe('choosing whether a session is sandboxed', () => {
  it('uses the sandbox in preferred mode when the machine has it', () => {
    const v = decide('preferred', 'Claude Code', there, plain);
    expect(v.use).toBe(true);
    expect(v.stamp).toMatchObject({ mode: 'preferred', active: true, backend: 'mxc' });
  });

  it('runs as before in preferred mode when it is missing, and says so on the session', () => {
    const v = decide('preferred', 'Claude Code', gone, plain);
    expect(v.use).toBe(false);
    expect(v.stamp.active).toBe(false);
    expect(v.stamp.note).toContain('Not sandboxed');
    expect(v.stamp.note).toContain('no process container');
  });

  it('refuses to start in required mode without it, with the reason', () => {
    expect(() => decide('required', 'Claude Code', gone, plain)).toThrow(SandboxRefusal);
    expect(() => decide('required', 'Claude Code', gone, plain)).toThrow(/required.*no process container/s);
    expect(decide('required', 'Claude Code', there, plain).use).toBe(true);
  });

  it('never uses it when off, and says the keys are readable', () => {
    const v = decide('off', 'Claude Code', there, plain);
    expect(v.use).toBe(false);
    expect(v.stamp.note).toContain('off');
  });

  it('keeps a mode that has no sandbox honest: full access is never called sandboxed', () => {
    const v = decide('preferred', 'Codex', there, full);
    expect(v.use).toBe(false);
    expect(v.stamp.note).toContain('no sandbox');
  });

  it('refuses unsandboxed full access under required, and the never-asking mode without a sandbox', () => {
    expect(() => gateMode('required', full, 'Codex', true)).toThrow(/no sandbox.*required/);
    expect(() => gateMode('preferred', full, 'Codex', false)).not.toThrow();
    expect(() => gateMode('preferred', never, 'Codex', false)).toThrow(/relies on the sandbox/);
    expect(() => gateMode('off', never, 'Codex', true)).toThrow(/off/);
    expect(() => gateMode('required', never, 'Codex', true)).not.toThrow();
    expect(() => gateMode('required', bypass, 'Claude Code', true)).not.toThrow();
  });
});

describe('the policy a sandboxed session gets', () => {
  const base = { root: 'D:/work/project', dataDir: 'C:/Users/me/AppData/Local/agent-command-center', read: ['C:/Windows'], write: ['C:/Users/me/.claude'], deny: [], privateNetwork: false };

  it('lets it write its project and denies the data folder', () => {
    const fs = mxcFilesystem(base);
    expect(fs.readwritePaths).toEqual(['D:/work/project', 'C:/Users/me/.claude']);
    expect(fs.deniedPaths).toContain('C:/Users/me/AppData/Local/agent-command-center');
    expect(fs.readonlyPaths).toEqual(['C:/Windows']);
  });

  it('enumerates the drive roots that path walking needs, without adding them as readable', () => {
    const fs = mxcFilesystem(base);
    expect(fs.enumeratePaths.map((p) => p.toLowerCase()).sort()).toEqual(['c:\\', 'd:\\']);
    expect(fs.readonlyPaths).not.toContain('C:\\');
  });

  it('adds the files and MCP server folders a turn needs, as read-only', () => {
    const fs = mxcFilesystem({ ...base, files: ['C:/Users/me/AppData/Local/agent-command-center/mcp-config/one.json'], mcpServers: [{ name: 'x', transport: 'stdio', command: 'node', args: ['C:/erza/mcp-server/erza-tools.ts'], env: {} }] });
    expect(fs.readonlyPaths).toContain('C:/Users/me/AppData/Local/agent-command-center/mcp-config/one.json');
    expect(fs.readonlyPaths.some((p) => p.endsWith('mcp-server'))).toBe(true);
    expect(mcpReadPaths([{ name: 'h', transport: 'http', url: 'http://x', headers: {} }])).toEqual([]);
  });

  it('does not list a read path twice when the project already covers it, and drops the duplicates in spelling', () => {
    const fs = mxcFilesystem({ ...base, read: ['D:\\work\\project', 'C:/Windows', 'c:\\windows'], write: [] });
    expect(fs.readonlyPaths).toEqual(['C:/Windows']);
  });

  it('keeps private addresses out of reach unless the owner allows them, and the bridge reachable', () => {
    const closed = mxcNetwork(false);
    expect(closed.egress.deny.flatMap((r) => r.to.map((t) => t.cidr))).toEqual(expect.arrayContaining(['10.0.0.0/8', '192.168.0.0/16', '169.254.0.0/16']));
    expect(closed.ingress).toEqual({ default: 'deny', hostLoopback: 'allow' });
  });

  it('keeps link-local and metadata addresses denied even with private network on', () => {
    expect(mxcNetwork(true).egress.deny).toEqual([{ to: [{ cidr: '169.254.0.0/16' }, { cidr: 'fe80::/10' }] }]);
    expect(mxcNetwork(false).egress.deny[0]).toEqual({ to: [{ cidr: '169.254.0.0/16' }, { cidr: 'fe80::/10' }] });
  });

  it('gives Codex the data folder as a deny in every mode, and writes only where the mode allows', () => {
    const own = codexProfile({ mode: 'workspace-write', deny: ['C:\\Users\\me\\AppData\\Local\\agent-command-center', 'D:/more'], network: false });
    const fsRules = ((own.permissions as Record<string, { filesystem: Record<string, unknown> }>).erza).filesystem;
    expect(own.default_permissions).toBe('erza');
    expect(fsRules['C:/Users/me/AppData/Local/agent-command-center']).toBe('deny');
    expect(fsRules['D:/more']).toBe('deny');
    expect(fsRules[':workspace_roots']).toEqual({ '.': 'write' });
    const read = ((codexProfile({ mode: 'read-only', deny: ['C:/d'], network: false }).permissions as Record<string, { filesystem: Record<string, unknown> }>).erza).filesystem;
    expect(read[':workspace_roots']).toEqual({ '.': 'read' });
    expect(read['C:/d']).toBe('deny');
    expect(((codexProfile({ mode: 'workspace-write', deny: ['C:/d'], network: true }).permissions as Record<string, { network?: unknown }>).erza).network).toEqual({ enabled: true });
  });

  it('builds one deny list for every backend: data folder, .env, sign-ins and keys, minus the runtime settings folder', () => {
    const deny = sandboxDenyPaths({ dataDir: 'C:/data', appRoot: 'C:/erza', secrets: ['C:/Users/me/.ssh', 'C:/Users/me/.claude/.credentials.json'], extra: ['D:/more'], runtimeOwn: ['C:/Users/me/.claude'] });
    expect(deny).toEqual(['C:/data', expect.stringMatching(/erza[\\/]\.env$/), 'C:/Users/me/.ssh', 'D:/more']);
    expect(sandboxDenyPaths({ dataDir: 'C:/data', appRoot: 'C:/erza', secrets: ['C:/Users/me/.claude/.credentials.json'], extra: [] })).toContain('C:/Users/me/.claude/.credentials.json');
  });
});

describe('the command line handed to the container', () => {
  it('quotes the way a Windows program parses it back', () => {
    expect(windowsCommandLine('C:\\Program Files\\nodejs\\node.exe', ['-e', 'console.log("hi")', 'plain', '', 'back\\'])).toBe('"C:\\Program Files\\nodejs\\node.exe" -e "console.log(\\"hi\\")" plain "" back\\');
    expect(windowsCommandLine('claude.exe', ['a b\\'])).toBe('claude.exe "a b\\\\"');
  });
});

function fakeChild(onStdin?: (text: string) => void): MxcChild & { killed: boolean; finish: (code: number) => void } {
  const stdin = new PassThrough();
  stdin.on('data', (d: Buffer) => onStdin?.(d.toString()));
  let done: (v: { exitCode: number; timedOut: boolean }) => void = () => {};
  const waited = new Promise<{ exitCode: number; timedOut: boolean }>((r) => { done = r; });
  const child = { id: 4242, killed: false, standardInput: stdin, standardOutput: new PassThrough(), standardError: new PassThrough(), wait: () => waited, kill() { child.killed = true; done({ exitCode: 1, timedOut: false }); }, dispose() {}, finish: (code: number) => done({ exitCode: code, timedOut: false }) };
  return child;
}

describe('the process the Claude SDK is handed', () => {
  it('bridges stdin, stdout and exit once the container is up, and reports the pid', async () => {
    const seen: string[] = [];
    const child = fakeChild((t) => seen.push(t));
    const proc = new SandboxedProcess(Promise.resolve(child));
    const out: string[] = [];
    proc.stdout.on('data', (d: Buffer) => out.push(d.toString()));
    const exited = new Promise<number | null>((r) => proc.on('exit', (code: number | null) => r(code)));
    await new Promise((r) => proc.once('spawn', r));
    expect(proc.pid).toBe(4242);
    proc.stdin.write('hello');
    (child.standardOutput as PassThrough).write('world');
    await new Promise((r) => setTimeout(r, 20));
    child.finish(0);
    expect(await exited).toBe(0);
    expect(seen.join('')).toBe('hello');
    expect(out.join('')).toBe('world');
    expect(proc.exitCode).toBe(0);
  });

  it('kills a container that was asked to stop before it came up', async () => {
    const child = fakeChild();
    let up: (c: MxcChild) => void = () => {};
    const proc = new SandboxedProcess(new Promise((r) => { up = r; }));
    proc.kill();
    up(child);
    await new Promise((r) => proc.on('exit', r));
    expect(child.killed).toBe(true);
    expect(proc.killed).toBe(true);
  });

  it('ignores a stop that comes after the container ended, so a late abort cannot take the server down', async () => {
    const child = fakeChild();
    let disposed = false;
    child.dispose = () => { disposed = true; };
    child.kill = () => { if (disposed) throw new Error('sandbox process has been disposed'); };
    const proc = new SandboxedProcess(Promise.resolve(child));
    await new Promise((r) => proc.once('spawn', r));
    child.finish(0);
    await new Promise((r) => proc.on('exit', r));
    expect(() => proc.kill()).not.toThrow();
    expect(proc.kill()).toBe(false);
  });

  it('does not throw when the container refuses a stop while running', async () => {
    const child = fakeChild();
    child.kill = () => { throw new Error('busy'); };
    const proc = new SandboxedProcess(Promise.resolve(child));
    await new Promise((r) => proc.once('spawn', r));
    expect(() => proc.kill()).not.toThrow();
    child.finish(0);
  });

  it('reports a container that could not start as an error and an exit, never silently', async () => {
    const proc = new SandboxedProcess(Promise.reject(new Error('no container')));
    const seen: string[] = [];
    proc.on('error', (e: Error) => seen.push(e.message));
    await new Promise((r) => proc.on('exit', r));
    expect(seen).toEqual(['no container']);
    expect(proc.exitCode).toBe(1);
  });
});

describe('preparing a turn', () => {
  const appRoot = tempDir('sandbox-app');
  fs.writeFileSync(path.join(appRoot, '.env'), 'ACC_SECRET=1');
  afterAll(() => removeTree(appRoot));
  const env = (extra: Record<string, string> = {}) => ({ ACC_DATA_DIR: 'C:/Users/me/AppData/Local/agent-command-center', ...extra });
  const requests: MxcRequest[] = [];
  const mxc = (supported = true): MxcModule => ({
    getPlatformSupport: () => ({ isSupported: supported, reason: supported ? '' : 'old build', availableMethods: supported ? ['processcontainer'] : [] }),
    probe: async () => ({ tier: 'base-container', probes: { baseContainerSupportsDenyPaths: true } }),
    spawn: async (request) => { requests.push(request); return fakeChild(); },
  });
  const sandbox = (mode: string, module: MxcModule | null, codex: RuntimeSandbox = there, extra: Record<string, string> = {}) => {
    const config = loadConfig(env({ ACC_AGENT_SANDBOX: mode, ACC_AGENT_SANDBOX_SCOPE: 'all', ...extra }));
    return new AgentSandbox(config, { dataDir: config.dataDir, appRoot, load: async () => module, codex: async () => codex, platform: 'win32', pythons: async () => [] });
  };
  const input = { root: 'D:/work/project', mode: plain, mcpServers: [] };

  it('is off for a runtime it does not cover', async () => {
    expect(await sandbox('required', null).prepare('gemini', input)).toBeNull();
  });

  it('starts Claude in the container with the data folder denied and no Bash tool', async () => {
    const prepared = await sandbox('preferred', mxc()).prepare('claude', input);
    expect(prepared?.stamp).toMatchObject({ active: true, backend: 'mxc' });
    expect(prepared?.claude?.disallowedTools).toEqual(['Bash']);
    const stderr: string[] = [];
    const pids: number[] = [];
    prepared!.claude!.spawn({ signal: new AbortController().signal, command:'C:\\Users\\me\\.local\\bin\\claude.exe', args: ['--print', 'two words'], cwd: 'D:/work/project', env: { PATH: 'C:\\Windows;C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps;C:\\Program Files\\Git\\cmd', KEEP: '1', GONE: undefined } }, { files: ['C:/Users/me/AppData/Local/agent-command-center/mcp-config/one.json'], onStderr: (t) => stderr.push(t), onPid: (p) => pids.push(p) });
    await new Promise((r) => setTimeout(r, 30));
    const request = requests.at(-1) as MxcRequest & { filesystem: { deniedPaths: string[]; readonlyPaths: string[]; readwritePaths: string[] } };
    expect(request.command).toBe('C:\\Users\\me\\.local\\bin\\claude.exe --print "two words"');
    expect(request.workingDirectory).toBe('D:/work/project');
    expect(request.filesystem.deniedPaths).toEqual(expect.arrayContaining(['C:/Users/me/AppData/Local/agent-command-center']));
    expect(request.filesystem.deniedPaths).toContain(path.join(appRoot, '.env'));
    expect(request.filesystem.deniedPaths.some((p) => p.endsWith('.credentials.json'))).toBe(false);
    expect(request.filesystem.readwritePaths[0]).toBe('D:/work/project');
    expect(request.filesystem.readonlyPaths).toContain('C:/Users/me/AppData/Local/agent-command-center/mcp-config/one.json');
    expect(request.environment).toEqual({ PATH: 'C:\\Windows;C:\\Program Files\\Git\\cmd', KEEP: '1', CLAUDE_CODE_USE_POWERSHELL_TOOL: '1', CLAUDE_CODE_TMPDIR: expect.stringMatching(/[\\/]tmp$/), UseSharedCompilation: 'false', GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'maintenance.auto', GIT_CONFIG_VALUE_0: 'false', GIT_CONFIG_KEY_1: 'gc.auto', GIT_CONFIG_VALUE_1: '0', HARNESS_ISOLATED: '1' });
    expect(request.inheritDefaultEnvironment).toBe(true);
    expect(pids).toEqual([4242]);
  });

  it('gives the container the configured build settings unless the session already set them', async () => {
    const prepared = await sandbox('preferred', mxc(), there, { ACC_AGENT_SANDBOX_ENV: 'UseSharedCompilation=false, DOTNET_TieredPGO=0,KEEP=from-config' }).prepare('claude', input);
    prepared!.claude!.spawn({ signal: new AbortController().signal, command: 'claude.exe', args: [], env: { keep: 'from-session' } }, { files: [], onStderr: () => {}, onPid: () => {} });
    await new Promise((r) => setTimeout(r, 30));
    expect(requests.at(-1)!.environment).toMatchObject({ UseSharedCompilation: 'false', DOTNET_TieredPGO: '0', keep: 'from-session' });
    expect(requests.at(-1)!.environment).not.toHaveProperty('KEEP');
  });

  it('refuses a build setting that is not NAME=value', () => {
    expect(() => loadConfig(env({ ACC_AGENT_SANDBOX_ENV: 'NO_EQUALS' }))).toThrow(/ACC_AGENT_SANDBOX_ENV/);
    expect(() => loadConfig(env({ ACC_AGENT_SANDBOX_ENV: 'bad name=1' }))).toThrow(/ACC_AGENT_SANDBOX_ENV/);
    expect(loadConfig(env({ ACC_AGENT_SANDBOX_ENV: '' })).agentSandboxEnv).toEqual({});
  });

  it('denies only sign-in files that exist, since the container refuses to start over a missing one', async () => {
    const present = path.join(appRoot, 'credentials.toml');
    fs.writeFileSync(present, 'token');
    const prepared = await sandbox('preferred', mxc(), there, { ACC_AGENT_SANDBOX_DENY_PATHS: `${present},${path.join(appRoot, 'missing.toml')}` }).prepare('claude', input);
    prepared!.claude!.spawn({ signal: new AbortController().signal, command: 'claude.exe', args: [], env: {} }, { files: [], onStderr: () => {}, onPid: () => {} });
    await new Promise((r) => setTimeout(r, 30));
    const denied = (requests.at(-1) as MxcRequest & { filesystem: { deniedPaths: string[] } }).filesystem.deniedPaths;
    expect(denied).toContain(present);
    expect(denied).not.toContain(path.join(appRoot, 'missing.toml'));
    expect(denied).toContain('C:/Users/me/AppData/Local/agent-command-center');
  });

  it('grants by name the install folders of the tools on the session PATH, and the registered Pythons', async () => {
    const tools = tempDir('sandbox-tools');
    const node = path.join(tools, 'nodejs'), scripts = path.join(tools, 'Python315', 'Scripts'), uv = path.join(tools, 'uv-python');
    for (const d of [node, scripts, uv]) fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(node, 'npm.cmd'), '');
    fs.writeFileSync(path.join(scripts, 'pip.exe'), '');
    fs.writeFileSync(path.join(uv, 'python.exe'), '');
    const config = loadConfig(env({ ACC_AGENT_SANDBOX: 'preferred', ACC_AGENT_SANDBOX_SCOPE: 'all' }));
    const s = new AgentSandbox(config, { dataDir: config.dataDir, appRoot, load: async () => mxc(), codex: async () => there, platform: 'win32', pythons: async () => [uv, path.join(tools, 'gone')] });
    const prepared = await s.prepare('claude', input);
    prepared!.claude!.spawn({ signal: new AbortController().signal, command: 'claude.exe', args: [], env: { Path: [node, scripts].join(path.delimiter), PATHEXT: '.EXE;.CMD' } }, { files: [], onStderr: () => {}, onPid: () => {} });
    await new Promise((r) => setTimeout(r, 30));
    const read = (requests.at(-1) as MxcRequest & { filesystem: { readonlyPaths: string[] } }).filesystem.readonlyPaths;
    expect(read).toEqual(expect.arrayContaining([node, path.join(tools, 'Python315'), uv]));
    expect(read).not.toContain(scripts);
    expect(read).not.toContain(path.join(tools, 'gone'));
  });

  it.skipIf(process.platform !== 'win32')("reads NuGet's user settings only while they hold no feed password or push key, checked again at each start", async () => {
    const roaming = tempDir('sandbox-nuget');
    const nuget = path.join(roaming, 'NuGet');
    fs.mkdirSync(path.join(nuget, 'config'), { recursive: true });
    fs.writeFileSync(path.join(nuget, 'NuGet.Config'), '<configuration><packageSources /></configuration>');
    const config = loadConfig(env({ ACC_AGENT_SANDBOX: 'preferred', ACC_AGENT_SANDBOX_SCOPE: 'all', APPDATA: roaming }));
    const s = new AgentSandbox(config, { dataDir: config.dataDir, appRoot, load: async () => mxc(), codex: async () => there, platform: 'win32', pythons: async () => [] });
    const read = async () => {
      const prepared = await s.prepare('claude', input);
      prepared!.claude!.spawn({ signal: new AbortController().signal, command: 'claude.exe', args: [], env: {} }, { files: [], onStderr: () => {}, onPid: () => {} });
      await new Promise((r) => setTimeout(r, 30));
      return (requests.at(-1) as MxcRequest & { filesystem: { readonlyPaths: string[] } }).filesystem.readonlyPaths;
    };
    expect(await read()).toContain(nuget);
    fs.writeFileSync(path.join(nuget, 'NuGet.Config'), '<configuration><apikeys><add key="https://www.nuget.org/api/v2/package" value="secret" /></apikeys></configuration>');
    expect(await read()).not.toContain(nuget);
    fs.writeFileSync(path.join(nuget, 'NuGet.Config'), '<configuration><packageSources /></configuration>');
    fs.writeFileSync(path.join(nuget, 'config', 'feed.config'), '<configuration><packageSourceCredentials><feed><add key="ClearTextPassword" value="x" /></feed></packageSourceCredentials></configuration>');
    expect(await read()).not.toContain(nuget);
    fs.rmSync(path.join(nuget, 'config', 'feed.config'));
    expect(await read()).toContain(nuget);
  });

  it('reads the registered Pythons once for many starts, and again after the kept time', async () => {
    let at = 0, reads = 0;
    const config = loadConfig(env({ ACC_AGENT_SANDBOX: 'preferred', ACC_AGENT_SANDBOX_SCOPE: 'all', ACC_AGENT_SANDBOX_REGISTRY_KEEP_MS: '1000' }));
    const s = new AgentSandbox(config, { dataDir: config.dataDir, appRoot, load: async () => mxc(), codex: async () => there, platform: 'win32', now: () => at, pythons: async () => { reads++; return []; } });
    for (let i = 0; i < 3; i++) await s.prepare('claude', input);
    expect(reads).toBe(1);
    at = 1_500;
    await s.prepare('claude', input);
    expect(reads).toBe(2);
  });

  it('falls back to running as before, with a note, when the container is missing in preferred mode', async () => {
    for (const module of [null, mxc(false)]) {
      const prepared = await sandbox('preferred', module).prepare('claude', input);
      expect(prepared?.claude).toBeUndefined();
      expect(prepared?.stamp.active).toBe(false);
      expect(prepared?.stamp.note).toContain('Not sandboxed');
    }
  });

  it('refuses to start in required mode when the container is missing', async () => {
    await expect(sandbox('required', null).prepare('claude', input)).rejects.toThrow(/required.*not installed/s);
    await expect(sandbox('required', mxc(false)).prepare('claude', input)).rejects.toThrow(/required.*old build/s);
  });

  it('says a non-Windows machine has no container, and never probes there', async () => {
    const config = loadConfig(env({ ACC_AGENT_SANDBOX: 'required' }));
    const linux = new AgentSandbox(config, { dataDir: config.dataDir, appRoot: '/erza', load: async () => { throw new Error('must not load'); }, codex: async () => gone, platform: 'linux' });
    await expect(linux.prepare('claude', input)).rejects.toThrow(/Windows only/);
  });

  it('gives Codex a permission profile in place of a sandbox mode, and refuses the never-asking mode without a sandbox', async () => {
    const prepared = await sandbox('preferred', mxc()).prepare('codex', { ...input, mode: never });
    expect(prepared?.codex?.config.default_permissions).toBe('erza');
    expect(JSON.stringify(prepared?.codex?.config)).toContain('"C:/Users/me/AppData/Local/agent-command-center":"deny"');
    const config = loadConfig(env({ ACC_AGENT_SANDBOX_SCOPE: 'all' }));
    const [present, ...missing] = config.homeSecretPaths;
    const signedIn = new AgentSandbox(config, { dataDir: config.dataDir, appRoot: 'C:/erza', load: async () => null, codex: async () => there, platform: 'win32', exists: (p) => p === present });
    const rules = (((await signedIn.prepare('codex', { ...input, mode: never }))?.codex?.config.permissions as Record<string, { filesystem: Record<string, unknown> }>).erza).filesystem;
    expect(rules[slashed('C:/erza/.env')]).toBe('deny');
    expect(rules[slashed(present)]).toBe('deny');
    for (const absent of missing) expect(rules[slashed(absent)]).toBeUndefined();
    await expect(sandbox('preferred', mxc(), gone).prepare('codex', { ...input, mode: never })).rejects.toThrow(/relies on the sandbox/);
    await expect(sandbox('required', mxc()).prepare('codex', { ...input, mode: full })).rejects.toThrow(/no sandbox/);
    const open = await sandbox('preferred', mxc()).prepare('codex', { ...input, mode: full });
    expect(open?.codex).toBeUndefined();
    expect(open?.stamp.active).toBe(false);
  });

  it('keeps one reading of availability for the probe interval, and re-reads after it', async () => {
    let probes = 0;
    const module = { ...mxc(), probe: async () => { probes++; return { tier: 'base-container' }; } };
    let now = 0;
    const config = loadConfig(env({ ACC_AGENT_SANDBOX: 'preferred', ACC_AGENT_SANDBOX_SCOPE: 'all', ACC_AGENT_SANDBOX_PROBE_MS: '1000' }));
    const s = new AgentSandbox(config, { dataDir: config.dataDir, appRoot: 'C:/erza', load: async () => module, codex: async () => there, platform: 'win32', now: () => now });
    await s.prepare('claude', input);
    await s.prepare('claude', input);
    expect(probes).toBe(1);
    now = 2000;
    await s.prepare('claude', input);
    expect(probes).toBe(2);
    expect((await s.status()).claude.available).toBe(true);
    expect(s.last()?.codex.available).toBe(true);
  });
});

describe('the setting', () => {
  it('defaults to preferred, takes off and required, and refuses anything else', () => {
    expect(loadConfig({}).agentSandbox).toBe('preferred');
    expect(loadConfig({ ACC_AGENT_SANDBOX: 'required' }).agentSandbox).toBe('required');
    expect(loadConfig({ ACC_AGENT_SANDBOX: 'off' }).agentSandbox).toBe('off');
    expect(() => loadConfig({ ACC_AGENT_SANDBOX: 'maybe' })).toThrow(/ACC_AGENT_SANDBOX/);
  });

  it('adds the folders the owner lists to the built-in ones instead of replacing them', () => {
    const builtIn = loadConfig({});
    const own = loadConfig({ ACC_AGENT_SANDBOX_READ_PATHS: 'D:/tools/a', ACC_AGENT_SANDBOX_WRITE_PATHS: 'D:/cache/b', ACC_AGENT_SANDBOX_DENY_PATHS: 'D:/secret/c' });
    expect(own.agentSandboxReadPaths).toEqual([...builtIn.agentSandboxReadPaths, 'D:/tools/a']);
    expect(own.agentSandboxWritePaths).toEqual([...builtIn.agentSandboxWritePaths, 'D:/cache/b']);
    expect(own.agentSandboxDenyPaths).toEqual([...builtIn.agentSandboxDenyPaths, 'D:/secret/c']);
    expect(loadConfig({ ACC_AGENT_SANDBOX_DENY_TOOLS: '' }).agentSandboxDenyTools).toEqual([]);
  });

  it('reads the toolchain folders that exist in the home folder, never the sign-in folders, and denies sign-in files inside them', () => {
    const home = tempDir('sandbox-home');
    try {
      for (const d of ['.cargo', '.rustup', 'go', '.m2', '.ssh', '.aws', path.join('.config', 'gh'), path.join('.config', 'git')]) fs.mkdirSync(path.join(home, d), { recursive: true });
      const config = loadConfig({ USERPROFILE: home, HOME: home });
      const read = config.agentSandboxReadPaths;
      const gitConfig = path.join(home, '.config', 'git');
      for (const d of ['.cargo', '.rustup', 'go', '.m2']) expect(read).toContain(path.join(home, d));
      expect(read).not.toContain(path.join(home, '.gradle'));
      expect(read).not.toContain(path.join(home, '.bun'));
      expect(read).toContain(gitConfig);
      expect(read.filter((p) => p !== gitConfig).some((p) => /[\\/](\.ssh|\.aws|\.config)([\\/]|$)/.test(p) || p === home)).toBe(false);
      expect(config.homeSecretPaths).toEqual(expect.arrayContaining([path.join(os.homedir(), '.config', 'git', 'credentials'), path.join(os.homedir(), '.git-credentials'), path.join(os.homedir(), 'AppData', 'Roaming', 'GitHub CLI'), path.join(os.homedir(), '.cargo', 'credentials.toml'), path.join(os.homedir(), '.m2', 'settings.xml'), path.join(os.homedir(), '.gradle', 'gradle.properties')]));
    } finally { removeTree(home); }
  });

  it('lets a sandboxed install write the package caches that exist, and nothing else in the home folder but .claude', () => {
    const home = tempDir('sandbox-caches');
    try {
      for (const d of [path.join('.nuget', 'packages'), path.join('.cargo', 'registry'), path.join('go', 'pkg', 'mod'), '.npm', '.templateengine', path.join('.dotnet', 'tools')]) fs.mkdirSync(path.join(home, d), { recursive: true });
      const write = loadConfig({ USERPROFILE: home, HOME: home }).agentSandboxWritePaths;
      for (const d of [path.join('.nuget', 'packages'), path.join('.cargo', 'registry'), path.join('go', 'pkg', 'mod'), '.npm', '.claude', '.templateengine']) expect(write).toContain(path.join(home, d));
      expect(write).not.toContain(path.join(home, '.cargo', 'git'));
      expect(write).not.toContain(path.join(home, '.dotnet', 'tools'));
      expect(write.filter((p) => p.startsWith(home)).every((p) => /\.claude$|packages$|registry$|mod$|\.npm$|\.templateengine$/.test(p))).toBe(true);
    } finally { removeTree(home); }
  });

  it.skipIf(process.platform !== 'win32')("lists NuGet's user settings for a restore, and keeps the global tool folders read-only", () => {
    const roaming = tempDir('sandbox-roaming');
    try {
      const nuget = path.join(roaming, 'NuGet');
      for (const d of [nuget, path.join(roaming, 'npm'), path.join(roaming, 'Python')]) fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(nuget, 'NuGet.Config'), '<configuration><packageSources /></configuration>');
      const plain = loadConfig({ APPDATA: roaming });
      expect(plain.agentSandboxReadPaths).toEqual(expect.arrayContaining([nuget, path.join(roaming, 'npm'), path.join(roaming, 'Python')]));
      expect(plain.agentSandboxWritePaths.some((p) => p.startsWith(roaming))).toBe(false);
    } finally { removeTree(roaming); }
  });
});
