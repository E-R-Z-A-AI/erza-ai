import path from 'node:path';
import { createApp, createServices, type AppDeps } from '../../server/src/app.ts';
import type { OperationRunner } from '../../server/src/features/harness/index.ts';
import type { ProjectRegistry } from '../../server/src/features/projects/index.ts';
import type { Toolchain } from '../../server/src/features/runtimes/index.ts';
import { createProviders, type ProviderAdapter, type SessionManager } from '../../server/src/features/sessions/index.ts';
import { loadConfig, type Config } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { tempDir } from './fixture.ts';

export interface TestApp {
  config: Config;
  store: Store;
  registry: ProjectRegistry;
  sessions: SessionManager;
  operations: OperationRunner;
  services: Omit<AppDeps, 'token' | 'toolchain'>;
  hono: import("hono").Hono;
  token: string;
  request: (path: string, init?: { method?: string; body?: unknown; headers?: Record<string, string>; token?: string | null }) => Promise<Response>;
  json: <T = Record<string, unknown>>(path: string, init?: { method?: string; body?: unknown; token?: string | null }) => Promise<{ status: number; body: T }>;
}

const tools: Toolchain = {
  tools: [{ id: 'pwsh', label: 'PowerShell', found: true, path: 'pwsh', version: '7' }, { id: 'git', label: 'Git', found: true, path: 'git', version: '2' }],
  providers: {},
  checkedAt: 'now',
};

// Nothing of the machine's own setup leaks into a test: skills, plugins, MCP configuration and the Codex CLI are
// all pointed at places that do not exist unless a test supplies them.
export function isolatedEnv(dataDir: string): Record<string, string> {
  const nowhere = path.join(dataDir, 'absent');
  return {
    ACC_AGENT_SANDBOX: 'off', ACC_AGENT_SANDBOX_UNATTENDED_OPTOUT: '1', ACC_AGENT_SANDBOX_UNATTENDED_REQUIRED_FROM: '2999-12-31', ACC_DATA_DIR: dataDir, ACC_PORT: '4599', ACC_PROJECTS_HOME: path.join(dataDir, 'projects-home'),
    ACC_SKILL_ROOTS: '', ACC_PLUGIN_MANIFEST: path.join(nowhere, 'installed_plugins.json'), ACC_CLAUDE_CONFIG: path.join(nowhere, 'claude.json'),
    ACC_MCP_CODEX_DISCOVERY: '0', ACC_MCP_REGISTRY_URL: 'http://127.0.0.1:9', ACC_ERZA_TOOLS_DEFAULT: '0', ACC_AGENT_DISCOVER_LOCAL: '0', ACC_KNOWLEDGE_AUTO_INDEX: '0', ACC_KNOWLEDGE_WARM_DELAY_MS: '0', ACC_ARTIFACT_WATCH: '0', ACC_GRAPH: '0', ACC_AGILE_DIGEST_ENABLED: '0',
    // The Claude CLI and CLAUDE.md are the person's own: a request that reaches the user-level tools must not change them.
    ACC_CLAUDE_PATH: path.join(nowhere, 'claude'), ACC_CLAUDE_USER_DIR: path.join(nowhere, 'claude-home'), ACC_USER_CLAUDE_MD: path.join(nowhere, 'CLAUDE.md'),
    ACC_COST_CLI: path.join(nowhere, 'ccusage.js'), ACC_CLAUDE_PROJECTS_DIR: path.join(nowhere, 'claude-projects'), ACC_CODEX_SESSIONS_DIR: path.join(nowhere, 'codex-sessions'),
  };
}

export function makeApp(env: Record<string, string> = {}, providers?: ProviderAdapter[], dataDir = tempDir('data'), overrides: Partial<AppDeps> = {}, fetchFn?: typeof fetch): TestApp {
  const environment = { ...isolatedEnv(dataDir), ...env };
  const config = loadConfig(environment);
  const store = new Store(config.dataDir);
  const token = store.issueToken();
  const services = createServices(config, store, providers ?? createProviders(config), environment, undefined, fetchFn);
  const { registry, sessions, operations } = services;
  const app = createApp({ ...services, token, toolchain: async () => tools, ...overrides });
  const LOCAL = '127.0.0.1:4599';
  const cookies = new Map<string, Promise<string>>();
  // A paired page is local or remote: a remote device pairs with a code for the remote host, as the page does.
  const cookie = (host: string, via: Record<string, string>) => {
    if (!cookies.has(host)) {
      const remote = host !== LOCAL;
      const headers = { ...via, host };
      cookies.set(host, Promise.resolve(app.request(`/pair?code=${services.auth.issueCode(remote ? 'remote' : undefined).code}`, { headers })).then((r) => r.headers.get('set-cookie')!.split(';')[0]!));
    }
    return cookies.get(host)!;
  };
  // Authenticates as the signed-in page does (cookie, same origin); pass `token` to act as the command line, or null for nobody.
  const request: TestApp['request'] = async (path, init = {}) => {
    const named = init.token !== undefined || init.headers?.['x-acc-token'] !== undefined || init.headers?.cookie !== undefined;
    const host = init.headers?.host ?? LOCAL;
    const via = Object.fromEntries(Object.entries(init.headers ?? {}).filter(([k]) => k.startsWith('tailscale-')));
    const auth: Record<string, string> = init.token === null || init.headers?.cookie !== undefined ? {} : named ? { 'x-acc-token': init.token ?? init.headers!['x-acc-token']! } : { cookie: await cookie(host, via), 'sec-fetch-site': 'same-origin' };
    const headers: Record<string, string> = { host: LOCAL, ...auth, ...init.headers };
    const raw = init.body instanceof Uint8Array;
    if (init.body !== undefined && !raw) headers['content-type'] = 'application/json';
    return app.request(path, { method: init.method ?? 'GET', headers, body: init.body === undefined ? undefined : raw || typeof init.body === 'string' ? init.body as BodyInit : JSON.stringify(init.body) });
  };
  const json: TestApp['json'] = async (path, init) => {
    const response = await request(path, init);
    return { status: response.status, body: (await response.json()) as never };
  };
  return { config, store, registry, sessions, operations, services, hono: app, token, request, json };
}

export async function waitFor<T>(probe: () => Promise<T | undefined | null | false>, timeoutMs = 60_000): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value) return value;
    if (Date.now() > until) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 200));
  }
}
