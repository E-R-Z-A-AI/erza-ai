import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { ProviderMode, RuntimeSandbox } from '../../contracts/api.ts';
import { loosened, projectIsolation, unattendedEntries } from '../../server/src/features/projects/isolation.ts';
import type { MxcModule, MxcRequest } from '../../server/src/features/sandbox/mxc-process.ts';
import { mxcNetwork, portsOutside } from '../../server/src/features/sandbox/policy.ts';
import { AgentSandbox } from '../../server/src/features/sandbox/service.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { networkEntry, type NetworkEntry } from '../../server/src/shared/net-guard/index.ts';
import { makeApp } from '../support/app.ts';
import { removeTree, tempDir } from '../support/fixture.ts';

const entry = (text: string) => networkEntry(text) as NetworkEntry;

describe('a private address a project opens', () => {
  it('reads an address, a range and a port, in both families', () => {
    expect(networkEntry('192.168.1.20')).toEqual({ cidr: '192.168.1.20/32', range: '192.168.0.0/16' });
    expect(networkEntry('10.0.0.0/24:5432')).toEqual({ cidr: '10.0.0.0/24', range: '10.0.0.0/8', port: 5432 });
    expect(networkEntry('[fd00::1]:80')).toEqual({ cidr: 'fd00::1/128', range: 'fc00::/7', port: 80 });
  });

  it('refuses this computer, link-local and metadata, public addresses, ranges wider than private and bad ports', () => {
    expect(networkEntry('127.0.0.1:5432')).toMatch(/this computer/);
    expect(networkEntry('169.254.169.254')).toMatch(/link-local or metadata/);
    expect(networkEntry('[fe80::1]:80')).toMatch(/link-local or metadata/);
    expect(networkEntry('8.8.8.8')).toMatch(/not a private address/);
    expect(networkEntry('10.0.0.0/7')).toMatch(/not a private address/);
    expect(networkEntry('10.0.0.5:70000')).toMatch(/port/);
    expect(networkEntry('nas.local')).toMatch(/not an address/);
  });

  it('is carved out of the private deny, with every other port of a port entry and ERZA ports kept shut', () => {
    const net = mxcNetwork(false, [entry('192.168.1.20:5432'), entry('10.0.0.0/24')], [4517, 4591]);
    const deny = net.egress.deny.slice(1);
    expect(deny[0]!.to.find((t) => t.cidr === '192.168.0.0/16')).toEqual({ cidr: '192.168.0.0/16', except: ['192.168.1.20/32'] });
    expect(deny[0]!.to.find((t) => t.cidr === '10.0.0.0/8')).toEqual({ cidr: '10.0.0.0/8', except: ['10.0.0.0/24'] });
    expect(deny).toContainEqual({ to: [{ cidr: '192.168.1.20/32' }], ports: portsOutside([5432]) });
    expect(deny.some((r) => r.to.some((t) => t.cidr === '10.0.0.0/24') && r.ports && !r.ports.some((p) => p.port === 4517))).toBe(false);
    expect(deny.at(-1)).toEqual({ to: [{ cidr: '192.168.1.20/32' }, { cidr: '10.0.0.0/24' }], ports: [{ port: 4517 }, { port: 4591 }] });
  });

  it('lists every port but the opened ones as ranges', () => {
    expect(portsOutside([5432])).toEqual([{ port: 1, endPort: 5431 }, { port: 5433, endPort: 65535 }]);
    expect(portsOutside([1, 3, 65535])).toEqual([{ port: 2 }, { port: 4, endPort: 65534 }]);
  });
});

describe('what a change opens', () => {
  it('counts only what was closed before', () => {
    expect(loosened(undefined, { readPaths: ['D:/a'], docker: true, codexNetwork: true }, false)).toEqual(['read D:/a', 'Docker', 'Codex network']);
    expect(loosened({ readPaths: ['D:/a'], docker: true }, { readPaths: ['D:/a'] }, false)).toEqual([]);
    expect(loosened(undefined, { codexNetwork: true }, true)).toEqual([]);
    expect(loosened({ codexNetwork: false }, undefined, true)).toEqual(['Codex network']);
  });
});

describe('a sandboxed session in a project that opened more', () => {
  const plain: ProviderMode = { value: 'default', label: 'Ask before acting', note: '' };
  const never: ProviderMode = { value: 'sandboxed', label: 'Sandboxed, no approvals', note: '', needsSandbox: true };
  const there: RuntimeSandbox = { available: true, backend: 'mxc', reason: '' };
  const requests: MxcRequest[] = [];
  const mxc: MxcModule = {
    getPlatformSupport: () => ({ isSupported: true, availableMethods: ['processcontainer'] }),
    probe: async () => ({ tier: 'base-container', probes: { baseContainerSupportsDenyPaths: true } }),
    spawn: async (request) => { requests.push(request); return { id: 1, standardInput: null, standardOutput: null, standardError: null, wait: () => new Promise(() => {}), kill: () => {}, dispose: () => {} }; },
  };
  const config = loadConfig({ ACC_DATA_DIR: 'C:/Users/me/AppData/Local/agent-command-center', ACC_AGENT_SANDBOX_SCOPE: 'all', ACC_AGENT_SANDBOX_DOCKER_PATHS: '//./pipe/docker_engine' });
  const isolation = { readPaths: ['D:/shared/assets'], writePaths: ['D:/shared/out'], docker: true as const, privateNetwork: ['192.168.1.20:5432'], codexNetwork: false };
  const sandbox = new AgentSandbox(config, { dataDir: config.dataDir, appRoot: 'C:/erza', load: async () => mxc, codex: async () => there, platform: 'win32', exists: () => true, projects: () => [{ id: 'p1', path: 'D:/work/project', isolation }] });

  it('lets Claude read, write, reach Docker and the opened address, and nothing of it in another project', async () => {
    const start = async (projectId: string) => {
      const prepared = await sandbox.prepare('claude', { root: 'D:/work/project', projectId, mode: plain, mcpServers: [] });
      prepared!.claude!.spawn({ signal: new AbortController().signal, command: 'claude.exe', args: [], env: {} }, { files: [], onStderr: () => {}, onPid: () => {} });
      await new Promise((r) => setTimeout(r, 20));
      return requests.at(-1) as MxcRequest & { filesystem: { readonlyPaths: string[]; readwritePaths: string[] }; network: ReturnType<typeof mxcNetwork> };
    };
    const opened = await start('p1');
    expect(opened.filesystem.readonlyPaths).toContain('D:/shared/assets');
    expect(opened.filesystem.readwritePaths).toEqual(expect.arrayContaining(['D:/shared/out', '//./pipe/docker_engine']));
    expect(JSON.stringify(opened.network)).toContain('192.168.1.20/32');
    const other = await start('p2');
    expect(other.filesystem.readonlyPaths).not.toContain('D:/shared/assets');
    expect(other.filesystem.readwritePaths).not.toContain('//./pipe/docker_engine');
    expect(JSON.stringify(other.network)).not.toContain('192.168.1.20');
  });

  it("denies Claude another project registered later inside one of the project's extra folders", async () => {
    const later = new AgentSandbox(config, { dataDir: config.dataDir, appRoot: 'C:/erza', load: async () => mxc, codex: async () => there, platform: 'win32', exists: () => true, projects: () => [{ id: 'p1', path: 'D:/work/project', isolation: { readPaths: ['D:/shared'] } }, { id: 'p3', path: 'D:/shared/client' }] });
    const prepared = await later.prepare('claude', { root: 'D:/work/project', projectId: 'p1', mode: plain, mcpServers: [] });
    prepared!.claude!.spawn({ signal: new AbortController().signal, command: 'claude.exe', args: [], env: {} }, { files: [], onStderr: () => {}, onPid: () => {} });
    await new Promise((r) => setTimeout(r, 20));
    const fs = (requests.at(-1) as MxcRequest & { filesystem: { readonlyPaths: string[]; deniedPaths: string[] } }).filesystem;
    expect(fs.readonlyPaths).toContain('D:/shared');
    expect(fs.deniedPaths).toContain('D:/shared/client');
  });

  it('gives Codex the extra write folders and Docker, and the project decides its network', async () => {
    const prepared = await sandbox.prepare('codex', { root: 'D:/work/project', projectId: 'p1', mode: never, mcpServers: [] });
    const erza = (prepared!.codex!.config.permissions as Record<string, { filesystem: Record<string, unknown>; network?: unknown }>).erza;
    expect(erza.filesystem['D:/shared/out']).toBe('write');
    expect(erza.filesystem['//./pipe/docker_engine']).toBe('write');
    expect(erza.network).toBeUndefined();
  });
});

describe('the Codex profile and other projects', () => {
  const never: ProviderMode = { value: 'sandboxed', label: 'Sandboxed, no approvals', note: '', needsSandbox: true };
  const there: RuntimeSandbox = { available: true, backend: 'mxc', reason: '' };
  const rules = async (env: Record<string, string>, projectId: string, root: string) => {
    const config = loadConfig({ ACC_DATA_DIR: 'C:/Users/me/AppData/Local/agent-command-center', ...env });
    const projects = [{ id: 'own', path: 'D:/work/own' }, { id: 'other', path: 'D:/work/other' }, { id: 'nested', path: 'D:/work/own/tools' }];
    const s = new AgentSandbox(config, { dataDir: config.dataDir, appRoot: 'C:/erza', load: async () => null, codex: async () => there, platform: 'win32', exists: () => true, projects: () => projects });
    return ((await s.prepare('codex', { root, projectId, mode: never, mcpServers: [] }))!.codex!.config.permissions as Record<string, { filesystem: Record<string, unknown>; network?: unknown }>).erza;
  };

  it('denies another registered project but not its own folder, a worktree of it or a project nested in it', async () => {
    const own = await rules({}, 'own', 'D:/work/own');
    expect(own.filesystem['D:/work/other']).toBe('deny');
    expect(own.filesystem['D:/work/own']).toBeUndefined();
    expect(own.filesystem['D:/work/own/tools']).toBeUndefined();
    const worktree = await rules({}, 'own', 'D:/copies/own-1');
    expect(worktree.filesystem['D:/work/own']).toBeUndefined();
    expect(worktree.filesystem['D:/work/other']).toBe('deny');
  });

  it('has network by default, and the setting turns it off', async () => {
    expect((await rules({}, 'own', 'D:/work/own')).network).toEqual({ enabled: true });
    expect((await rules({ ACC_CODEX_WORKSPACE_NETWORK: '0' }, 'own', 'D:/work/own')).network).toBeUndefined();
  });

  it('starts off on a cloud host, where a command could reach the metadata address, unless the setting turns it on', () => {
    for (const host of [{ AWS_EXECUTION_ENV: 'AWS_ECS_FARGATE' }, { ECS_CONTAINER_METADATA_URI: 'http://169.254.170.2/v3' }, { GOOGLE_CLOUD_PROJECT: 'p' }, { WEBSITE_INSTANCE_ID: 'i' }, { KUBERNETES_SERVICE_HOST: '10.0.0.1' }]) {
      expect(loadConfig(host).codexWorkspaceNetwork, JSON.stringify(host)).toBe(false);
    }
    expect(loadConfig({ KUBERNETES_SERVICE_HOST: '10.0.0.1', ACC_CODEX_WORKSPACE_NETWORK: '1' }).codexWorkspaceNetwork).toBe(true);
    expect(loadConfig({}).codexWorkspaceNetwork).toBe(true);
  });

  it("keeps Codex's own sandbox, which reads the whole disk, without network unless asked", () => {
    expect(loadConfig({}).codexOwnSandboxNetwork).toBe(false);
    expect(loadConfig({ ACC_CODEX_OWN_SANDBOX_NETWORK: '1' }).codexOwnSandboxNetwork).toBe(true);
  });
});

describe('changing a project isolation', () => {
  const outside = tempDir('iso-outside');
  afterAll(() => removeTree(outside));

  it('opens only from the page on this computer, with before and after in Activity; the phone and token file are refused', async () => {
    const t = makeApp({ ACC_CLI_FULL: '0', ACC_REMOTE_HOSTS: 'box.tailnet.ts.net', ACC_REMOTE_FULL: '1' });
    const project = (await t.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { name: 'Iso' } })).body.project;
    const body = { isolation: { readPaths: [outside], privateNetwork: ['192.168.1.20:5432'] } };
    const remote = { host: 'box.tailnet.ts.net', 'tailscale-user-login': 'me@example.com' };
    expect((await t.request(`/api/projects/${project.id}`, { method: 'PATCH', body, headers: remote })).status).toBe(403);
    expect((await t.request(`/api/projects/${project.id}`, { method: 'PATCH', body, token: t.token })).status).toBe(403);
    expect(t.registry.get(project.id)!.isolation).toBeUndefined();
    const cookie = (await t.request(`/pair?code=${t.services.auth.issueCode().code}`, { token: null })).headers.get('set-cookie')!.split(';')[0]!;
    const page = (b: unknown) => t.request(`/api/projects/${project.id}`, { method: 'PATCH', token: null, body: b, headers: { cookie, 'sec-fetch-site': 'same-origin' } });
    expect((await page(body)).status).toBe(200);
    expect(t.registry.get(project.id)!.isolation).toEqual({ readPaths: [outside], privateNetwork: ['192.168.1.20:5432'] });
    const row = t.services.audit.snapshot({ area: 'approvals' }).rows.find((r) => r.action === 'agent isolation changed')!;
    expect(row.detail).toContain('the defaults -> read');
    expect(row.outcome).toBe('loosened: 2');
    expect((await page({ isolation: null })).status).toBe(200);
    expect(t.registry.get(project.id)!.isolation).toBeUndefined();
  });

  it('never opens sign-ins, ERZA data, another project or ERZA ports, even from the page', async () => {
    const t = makeApp({ ACC_CLI_FULL: '0' });
    const a = (await t.json<{ project: { id: string; path: string } }>('/api/projects', { method: 'POST', body: { name: 'A' } })).body.project;
    const inner = path.join(outside, 'inner');
    fs.mkdirSync(inner, { recursive: true });
    await t.json('/api/projects', { method: 'POST', body: { path: inner } });
    const cookie = (await t.request(`/pair?code=${t.services.auth.issueCode().code}`, { token: null })).headers.get('set-cookie')!.split(';')[0]!;
    const page = (isolation: unknown) => t.request(`/api/projects/${a.id}`, { method: 'PATCH', token: null, body: { isolation }, headers: { cookie, 'sec-fetch-site': 'same-origin' } });
    for (const [isolation, said] of [
      [{ readPaths: [os.homedir()] }, /sign-ins or keys/],
      [{ writePaths: [t.config.dataDir] }, /ERZA's data folder/],
      [{ readPaths: [outside] }, /another registered project/],
      [{ readPaths: [inner] }, /another registered project/],
      [{ privateNetwork: [`10.0.0.5:${t.config.port}`] }, /ERZA's own/],
      [{ privateNetwork: ['169.254.169.254'] }, /metadata/],
    ] as const) {
      const res = await page(isolation);
      expect(res.status, JSON.stringify(isolation)).toBe(400);
      expect(((await res.json()) as { error: string }).error).toMatch(said);
    }
    expect(t.registry.get(a.id)!.isolation).toBeUndefined();
  });
});

describe('a folder a project opens', () => {
  const bounds = (folder: (x: unknown) => string) => ({ secrets: [], dataDir: path.join(os.tmpdir(), 'erza-data-x'), appRoot: path.join(os.tmpdir(), 'erza-app-x'), others: [], reservedPorts: [], limit: 10, folder });

  it('is refused as a network share or device path, however it is written or resolves', () => {
    for (const raw of [String.raw`\\server\share\x`, String.raw`\\?\C:\Windows`, String.raw`\\.\C:\Windows`, '//server/share/x', String.raw`\\?\UNC\server\share`]) {
      expect(() => projectIsolation({ readPaths: [raw] }, bounds((x) => String(x))), raw).toThrow(/local/);
    }
    expect(() => projectIsolation({ writePaths: [String.raw`Z:\work`] }, bounds(() => String.raw`\\server\share\work`)), 'resolved').toThrow(/local/);
  });

  it('is kept when it is a local folder', () => {
    const local = path.join(os.tmpdir(), 'shared-assets');
    expect(projectIsolation({ readPaths: [local] }, bounds((x) => String(x)))).toEqual({ readPaths: [local] });
  });
});

describe("a project's unattended commands", () => {
  it('takes plain tool commands and refuses shells, interpreters, runners and anything a shell reads', () => {
    expect(unattendedEntries(['gradle test', ' mvn   verify* ', 'gradle test'], 10, 200)).toEqual(['gradle test', 'mvn verify*']);
    expect(unattendedEntries([], 10, 200)).toBeUndefined();
    for (const bad of ['bash -c *', 'python manage.py test', 'npx *', 'node.exe x', 'pwsh', '*', 'gradle test; rm x', 'gradle $(x)', 'env FOO=1 make']) expect(() => unattendedEntries([bad], 10, 200), bad).toThrow();
  });

  it('refuses versioned interpreters, script hosts and build runners, and needs a plain subcommand for a tool with many', () => {
    for (const bad of ['python3.12 x', 'pythonw x', 'node22 x', 'perl5.36 x', 'java -jar x', 'javaw x', 'jshell', 'cscript x', 'wscript x', 'mshta x', 'rundll32 x', 'regsvr32 x', 'msbuild', 'make test', 'awk x', 'gawk x', 'ruby x', 'php x', 'deno test', 'bun test',
      'dotnet', 'dotnet *', 'dotnet t*', 'dotnet -h', 'dotnet exec x', 'dotnet fsi', 'dotnet run', 'npm exec x', 'npm x y', 'pnpm dlx x', 'yarn dlx x', 'cargo run', 'go run .', 'git -c x', 'docker run x', 'docker exec x', 'kubectl exec x', 'npm']) {
      expect(() => unattendedEntries([bad], 10, 200), bad).toThrow();
    }
    expect(unattendedEntries(['dotnet test', 'npm test', 'cargo build', 'go test ./...', 'git status', 'kubectl get pods'], 10, 200)).toHaveLength(6);
  });

  it('opens only from the page, and Activity has the list before and after', async () => {
    const t = makeApp({ ACC_CLI_FULL: '0' });
    const project = (await t.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { name: 'Run' } })).body.project;
    expect((await t.request(`/api/projects/${project.id}`, { method: 'PATCH', body: { unattendedAllow: ['gradle test'] }, token: t.token })).status).toBe(403);
    const cookie = (await t.request(`/pair?code=${t.services.auth.issueCode().code}`, { token: null })).headers.get('set-cookie')!.split(';')[0]!;
    const page = (b: unknown) => t.request(`/api/projects/${project.id}`, { method: 'PATCH', token: null, body: b, headers: { cookie, 'sec-fetch-site': 'same-origin' } });
    expect((await page({ unattendedAllow: ['bash -c *'] })).status).toBe(400);
    expect((await page({ unattendedAllow: ['gradle test'] })).status).toBe(200);
    expect(t.registry.get(project.id)!.unattendedAllow).toEqual(['gradle test']);
    const row = t.services.audit.snapshot({ area: 'approvals' }).rows.find((r) => r.action === 'unattended commands changed')!;
    expect(row).toMatchObject({ detail: 'none -> gradle test', outcome: 'loosened' });
  });
});
