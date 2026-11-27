import { describe, expect, it, vi } from 'vitest';
import type { Project, SessionRecord } from '../../contracts/api.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { REMOTE_DENIED, remoteHosts, TAILSCALE_FUNNEL_HEADER, TAILSCALE_LOGIN_HEADER } from '../../server/src/shared/remote.ts';
import { makeApp, type TestApp } from '../support/app.ts';

const HOST = 'mybox.tail1234.ts.net';
const ALICE = 'alice@example.com';
const BOB = 'bob@example.com';
const remoteEnv = (extra: Record<string, string> = {}) => ({ ACC_REMOTE_HOSTS: HOST, ACC_REMOTE_USERS: `${ALICE},${BOB}`, ...extra });
const remote = (app: TestApp, path: string, init: { method?: string; body?: unknown; login?: string | null; headers?: Record<string, string> } = {}) =>
  app.request(path, { method: init.method, body: init.body, headers: { host: HOST, ...(init.login === null ? {} : { [TAILSCALE_LOGIN_HEADER]: init.login ?? ALICE }), ...init.headers } });
const remoteRows = (app: TestApp) => app.services.audit.snapshot({ area: 'remote' }).rows.reverse();

// One request per rule that the rule refuses; bodies only where the rule looks at the body.
const SAMPLES: Record<string, { method: string; path: string; body?: unknown }> = {
  'Changing an approval policy': { method: 'PATCH', path: '/api/projects/p1', body: { approvalPolicy: { shell: 'allow-logged' } } },
  "Keeping the runtime's own MCP servers": { method: 'PATCH', path: '/api/projects/p1', body: { keepRuntimeMcp: true } },
  'Letting a project reach a private address': { method: 'PATCH', path: '/api/projects/p1', body: { privateHosts: [] } },
  "Changing a project's agent isolation": { method: 'PATCH', path: '/api/projects/p1', body: { isolation: null } },
  "Changing a project's unattended commands": { method: 'PATCH', path: '/api/projects/p1', body: { unattendedAllow: [] } },
  'Trusting a project for agent scripts': { method: 'PATCH', path: '/api/projects/p1', body: { trustedScripts: true } },
  'Letting a project take webhooks or schedules every few minutes': { method: 'PATCH', path: '/api/projects/p1', body: { triggers: { webhooks: true } } },
  'Letting bypass mode run commands ERZA cannot read': { method: 'PATCH', path: '/api/projects/p1', body: { runUnreadable: true } },
  'Allowing Codex full access': { method: 'PATCH', path: '/api/projects/p1', body: { fullAccess: true } },
  'Registering a folder as a project': { method: 'POST', path: '/api/projects', body: { path: 'C:/x' } },
  'Removing a project': { method: 'DELETE', path: '/api/projects/p1' },
  'Accepting what a project folder starts by itself': { method: 'POST', path: '/api/projects/p1/runs/accept' },
  'Turning study mode off': { method: 'PUT', path: '/api/projects/p1/runs/study', body: { on: false } },
  'Installing, updating or replacing the kit': { method: 'POST', path: '/api/projects/p1/operations', body: { op: 'replace-kit' } },
  "Running the project's verification gates": { method: 'POST', path: '/api/projects/p1/operations', body: { op: 'verify-execute' } },
  'Writing a kit decision': { method: 'POST', path: '/api/memory/kit/p1/decisions', body: { title: 'x' } },
  'Drafting a merged skill': { method: 'POST', path: '/api/skills/merge/draft', body: { skillIds: [] } },
  'Saving a merged skill': { method: 'POST', path: '/api/skills/merge/d1/save', body: { name: 'x', body: 'x' } },
  'Drafting a skill from a session': { method: 'POST', path: '/api/sessions/s1/skill-draft', body: {} },
  'Adding an MCP connection': { method: 'POST', path: '/api/mcp/connections', body: { name: 'x', url: 'https://x.example/mcp' } },
  'Removing an MCP connection': { method: 'DELETE', path: '/api/mcp/connections/c1' },
  'Trusting an MCP connection': { method: 'POST', path: '/api/mcp/connections/c1/trust' },
  'Enabling an MCP connection for a project': { method: 'PUT', path: '/api/projects/p1/mcp/c1', body: { enabled: true } },
  'Approving MCP tools': { method: 'POST', path: '/api/projects/p1/mcp/c1/approve' },
  'Changing an MCP tool rule': { method: 'PUT', path: '/api/projects/p1/mcp/c1/tools/t1', body: { rule: 'allow' } },
  'Adding a pack': { method: 'POST', path: '/api/packs/k1/fetch' },
  'Removing a pack': { method: 'DELETE', path: '/api/packs/k1' },
  'Making or updating a pack of your own': { method: 'POST', path: '/api/packs/yours/discover', body: { url: 'http://x.example/r' } },
  'Changing a pack of your own': { method: 'PATCH', path: '/api/packs/yours/y1', body: { name: 'x' } },
  'Deleting a pack of your own': { method: 'DELETE', path: '/api/packs/yours/y1' },
  'Changing where an app account is usable': { method: 'PUT', path: '/api/connections/c1/projects', body: { projects: null } },
  'Changing where a persona works': { method: 'PUT', path: '/api/personas/p1/placement', body: { projects: null } },
  "Resetting a persona's overlay": { method: 'DELETE', path: '/api/personas/p1/placement/p2' },
  "Changing a project's limits": { method: 'PUT', path: '/api/projects/p1/limits', body: { allowedModels: ['m1'] } },
  "Resetting a project's limits": { method: 'DELETE', path: '/api/projects/p1/limits/allowedModels' },
  'Changing model settings': { method: 'PUT', path: '/api/models/m1', body: {} },
  'Changing the user-level Claude Code setup': { method: 'POST', path: '/api/user-harness/enable', body: {} },
  'Running a session without isolation': { method: 'POST', path: '/api/sessions', body: { projectId: 'p1', withoutIsolation: true } },
  'Converting a user-level hook to PowerShell': { method: 'POST', path: '/api/sandbox/hooks/convert', body: { ref: 'Stop/0/0' } },
  'Giving model consent': { method: 'POST', path: '/api/models/m1/consent' },
  'Adding an API provider': { method: 'POST', path: '/api/providers', body: {} },
  'Changing an API provider': { method: 'PUT', path: '/api/providers/p1', body: {} },
  'Removing an API provider': { method: 'DELETE', path: '/api/providers/p1' },
  'Storing an API key': { method: 'PUT', path: '/api/providers/p1/key', body: { value: 'k' } },
  'Deleting a stored API key': { method: 'DELETE', path: '/api/providers/p1/key' },
  'Giving provider consent': { method: 'POST', path: '/api/providers/p1/consent' },
  'Downloading a model': { method: 'POST', path: '/api/providers/p1/pull', body: { name: 'qwen3' } },
  'Testing a model server': { method: 'POST', path: '/api/agents/probe', body: { baseUrl: 'http://127.0.0.1:11434', protocol: 'ollama', model: 'm' } },
  'Turning a schedule on': { method: 'PATCH', path: '/api/schedules/s1', body: { enabled: true } },
  'Merging or discarding a separate copy': { method: 'POST', path: '/api/isolation/sessions/x1/merge' },
  'Removing a leftover copy': { method: 'POST', path: '/api/isolation/orphans/remove' },
  'Writing a comment on a file': { method: 'POST', path: '/api/projects/p1/comments', body: { path: 'a.md' } },
  'Changing a comment on a file': { method: 'PATCH', path: '/api/projects/p1/comments/c1', body: { text: 'x' } },
  'Removing a comment on a file': { method: 'DELETE', path: '/api/projects/p1/comments/c1' },
  'Marking comments as sent': { method: 'POST', path: '/api/projects/p1/comments/message', body: { ids: ['c1'], hand: true } },
  'Showing a file in its folder': { method: 'POST', path: '/api/projects/p1/artifact/reveal', body: { path: 'a.md' } },
  'Going back to a restore point': { method: 'POST', path: '/api/projects/p1/restore-points/0123456789abcdef0123456789abcdef01234567/restore', body: { include: 'agent', confirm: true, count: 1 } },
  'Adding a skill folder': { method: 'POST', path: '/api/skills/sources', body: { path: 'C:/x' } },
  'Removing a skill folder': { method: 'DELETE', path: '/api/skills/sources', body: { path: 'C:/x' } },
  'Starting a team run': { method: 'POST', path: '/api/sessions', body: { projectId: 'p1', provider: 'x', prompt: 'x', team: { maxParallel: 1, allowedProfiles: ['x'], isolateChildren: false } } },
  'Continuing a team lead': { method: 'POST', path: '/api/sessions/lead1/continue', body: { prompt: 'go on' } },
  'Adding an agent profile': { method: 'POST', path: '/api/agents/profiles', body: {} },
  'Changing an agent profile': { method: 'PUT', path: '/api/agents/profiles/a1', body: {} },
  'Delegating team work': { method: 'POST', path: '/api/projects/p1/tools/team/delegate', body: { leadId: 'lead1' } },
  'Removing an agent profile': { method: 'DELETE', path: '/api/agents/profiles/a1' },
  'Letting a cloud chat model read finished turns': { method: 'PUT', path: '/api/memory/cloud-proposals', body: { on: true } },
  'Importing a chat history': { method: 'POST', path: '/api/memory/import' },
  'Voice input': { method: 'POST', path: '/api/voice/transcribe' },
  'Running a session with permissions bypassed': { method: 'POST', path: '/api/sessions', body: { confirmDangerous: true } },
  'Using the quick assistant': { method: 'POST', path: '/api/assistant/route', body: { text: 'open models' } },
  'Allowing a session to send data it saw again': { method: 'POST', path: '/api/sessions/s1/data-labels/secret/clear' },
  'Letting requests in unattended runs wait for you': { method: 'PATCH', path: '/api/projects/p1', body: { unattendedWait: true } },
  "Letting a project's agents work without asking": { method: 'PATCH', path: '/api/projects/p1', body: { autonomy: 'auto' } },
  "Running a project's own tests on this computer outside the sandbox": { method: 'PATCH', path: '/api/projects/p1', body: { hostChecks: true } },
  'Letting ERZA open staged kit tasks by committing to the project': { method: 'PATCH', path: '/api/projects/p1', body: { openStaged: true } },
  'Adding a command rule': { method: 'POST', path: '/api/projects/p1/command-rules', body: { pattern: 'npm test' } },
  'Removing a command rule': { method: 'DELETE', path: '/api/projects/p1/command-rules/r1' },
  'Always allowing a command from its approval': { method: 'POST', path: '/api/sessions/s1/approvals/a1', body: { decision: 'allow-always' } },
  'Changing a setting': { method: 'PUT', path: '/api/settings/ACC_DEFAULT_MODE', body: { value: 'bypassPermissions' } },
  'Resetting a setting': { method: 'DELETE', path: '/api/settings/ACC_MAX_RUNNING_SESSIONS' },
  'Updating or restarting ERZA': { method: 'POST', path: '/api/lifecycle/update', body: {} },
  'Connecting a Telegram bot': { method: 'PUT', path: '/api/approval-channels/telegram/token', body: { token: 'x' } },
  'Pairing a phone to approve commands': { method: 'POST', path: '/api/approval-channels/telegram/pair', body: {} },
  'Connecting an app account': { method: 'POST', path: '/api/connections', body: { service: 'x' } },
  'Adding a service definition': { method: 'POST', path: '/api/connections/services', body: {} },
  "Changing an app's sign-in details": { method: 'PUT', path: '/api/connections/apps/x', body: {} },
  "Changing a persona's profile, limits or budget": { method: 'PUT', path: '/api/personas/p1', body: {} },
  'Writing a memory entry': { method: 'POST', path: '/api/memory/entries', body: {} },
  'Accepting every proposed memory': { method: 'POST', path: '/api/memory/proposed/accept-all', body: {} },
  'Installing a program': { method: 'POST', path: '/api/setup/install/x', body: {} },
  'Signing out every paired device': { method: 'POST', path: '/api/pairing/revoke-all', body: {} },
  'Dumping the whole database': { method: 'POST', path: '/api/lifecycle/structured-dump' },
  'Allowing a command ERZA flagged as dangerous': { method: 'POST', path: '/api/sessions/flag1/approvals/a1', body: { decision: 'allow' } },
};

// Refused by their route as well, whatever ACC_REMOTE_FULL says.
const NEVER_REMOTE = new Set(['Updating or restarting ERZA', 'Dumping the whole database', 'Signing out every paired device', 'Installing a program', 'Connecting a Telegram bot', 'Pairing a phone to approve commands', 'Changing an approval policy', "Keeping the runtime's own MCP servers", 'Trusting a project for agent scripts', 'Letting bypass mode run commands ERZA cannot read', 'Allowing Codex full access', 'Running a session without isolation', 'Converting a user-level hook to PowerShell', 'Letting requests in unattended runs wait for you', "Letting a project's agents work without asking", "Running a project's own tests on this computer outside the sandbox", 'Letting ERZA open staged kit tasks by committing to the project']);

// A pending approval ERZA marked dangerous.
const FLAGGED = { kind: 'approval', approvalId: 'a1', tool: 'Bash', summary: 'rm -rf ~', state: 'pending', danger: 'recursive delete' };

describe('ACC_REMOTE_HOSTS', () => {
  it('takes exact tailnet host names and refuses everything else', () => {
    expect(remoteHosts(` MyBox.Tail1234.ts.net , other.tail1234.ts.net:8443 `)).toEqual(['mybox.tail1234.ts.net', 'other.tail1234.ts.net:8443']);
    expect(remoteHosts(undefined)).toEqual([]);
    expect(remoteHosts('')).toEqual([]);
    const refused: [string, RegExp][] = [
      ['*.tail1234.ts.net', /no wildcards/], ['mybox.*.ts.net', /no wildcards/],
      ['funnel.tail1234.ts.net', /public access/], ['mybox.public.ts.net', /public access/], ['mybox.FUNNEL.ts.net', /public access/],
      ['https://mybox.tail1234.ts.net', /host names like/], ['mybox.tail1234.ts.net/path', /host names like/],
      ['100.64.0.1', /host names like/], ['100.64.0.1:443', /host names like/], ['[::1]', /host names like/],
      ['localhost.tail1234.ts.net', /host names like/], ['localhost', /host names like/],
      ['mybox', /host names like/], ['mybox:443', /host names like/], ['-bad.ts.net', /host names like/], ['user@mybox.ts.net', /host names like/],
    ];
    for (const [raw, why] of refused) {
      expect(() => remoteHosts(raw), raw).toThrow(why);
      expect(() => loadConfig({ ACC_REMOTE_HOSTS: raw }), raw).toThrow();
    }
    // One bad entry refuses the whole list.
    expect(() => remoteHosts(`${HOST},*.ts.net`)).toThrow();
  });
});

describe('a request naming the remote host', () => {
  it('needs a Tailscale identity on the allow list and never Funnel traffic', async () => {
    const app = makeApp(remoteEnv());
    expect((await remote(app, '/api/projects')).status).toBe(200);
    expect((await remote(app, '/api/projects', { login: ' ALICE@Example.com ' })).status).toBe(200);
    const none = await remote(app, '/api/projects', { login: null });
    expect(none.status).toBe(403);
    expect(((await none.json()) as { error: string }).error).toMatch(/tailscale serve/);
    expect((await remote(app, '/api/projects', { login: '' })).status).toBe(403);
    expect((await remote(app, '/api/projects', { login: 'mallory@example.com' })).status).toBe(403);
    expect((await remote(app, '/api/projects', { headers: { [TAILSCALE_FUNNEL_HEADER]: '1' } })).status).toBe(403);
    // Not even the web page is served to a refused identity.
    expect((await remote(app, '/', { login: null })).status).toBe(403);
    // The token still applies behind the identity.
    expect((await app.request('/api/projects', { headers: { host: HOST, [TAILSCALE_LOGIN_HEADER]: ALICE }, token: null })).status).toBe(401);

    const denials = remoteRows(app).filter((r) => r.action === 'remote request denied');
    expect(denials).toHaveLength(5);
    expect(denials.every((r) => r.outcome === 'denied' && r.actor === 'person')).toBe(true);
    expect(denials.map((r) => r.detail.split(' via ')[0])).toEqual(['no Tailscale identity', 'no Tailscale identity', 'mallory@example.com', ALICE, 'no Tailscale identity']);
  });

  it('refuses every high-risk change unless ACC_REMOTE_FULL=1, and lets session approvals through', async () => {
    expect(Object.keys(SAMPLES).sort()).toEqual(REMOTE_DENIED.map((r) => r.what).sort());
    const app = makeApp(remoteEnv());
    const full = makeApp(remoteEnv({ ACC_REMOTE_FULL: '1' }));
    // lead1 stands for a session that leads a team.
    for (const a of [app, full]) vi.spyOn(a.sessions, 'get').mockImplementation((id) => (id === 'lead1' ? { id, team: { maxParallel: 1, allowedProfiles: [], isolateChildren: false } } as unknown as SessionRecord : id === 'flag1' ? { id, events: [FLAGGED] } as unknown as SessionRecord : undefined));
    for (const [what, s] of Object.entries(SAMPLES)) {
      const denied = await remote(app, s.path, { method: s.method, body: s.body });
      expect(denied.status, what).toBe(403);
      expect(((await denied.json()) as { error: string }).error, what).toContain(`${what} is not allowed from a remote device`);
      const passed = await remote(full, s.path, { method: s.method, body: s.body });
      if (NEVER_REMOTE.has(what)) expect(((await passed.json()) as { error: string }).error, what).toMatch(/only on this computer/);
      // Teams start only from a workflow step now, so the route refuses them from anywhere.
      else if (what === 'Starting a team run') expect(((await passed.json()) as { error: string }).error, what).toMatch(/Teams are built in Workflows/);
      else expect(passed.status, what).not.toBe(403);
    }
    expect(remoteRows(app).filter((r) => r.action === 'remote request denied')).toHaveLength(REMOTE_DENIED.length);
    // A risky setting's confirm is the person's at the computer, whatever ACC_REMOTE_FULL says.
    const risky = await remote(full, '/api/settings/ACC_GUARD_BREAKER_REFUSALS', { method: 'PUT', body: { value: '0', confirmDangerous: true } });
    expect(risky.status).toBe(403);
    expect(((await risky.json()) as { error: string }).error).toMatch(/only on this computer/);
    expect((await remote(full, '/api/settings/ACC_GUARD_BREAKER_REFUSALS', { method: 'DELETE', body: { confirmDangerous: true } })).status).toBe(403);
    expect(full.config.guardBreakerRefusals).toBe(5);
    // A malformed body on a rule that reads it is refused, not waved through.
    expect((await remote(app, '/api/projects/p1', { method: 'PATCH', body: '{"approvalPolicy":' })).status).toBe(403);

    expect((await remote(app, '/api/sessions/flag1/approvals/a1', { method: 'POST', body: { decision: 'deny' } })).status).not.toBe(403);
    expect((await remote(app, '/api/sessions/flag1/approvals/a2', { method: 'POST', body: { decision: 'allow' } })).status).not.toBe(403);
    const decision = await remote(app, '/api/sessions/s1/approvals/a1', { method: 'POST', body: { decision: 'allow' } });
    expect(decision.status).toBe(404);
    expect((await remote(app, '/api/schedules/s1', { method: 'PATCH', body: { enabled: false } })).status).toBe(403);
    // Continuing and cancelling an ordinary session stay allowed.
    expect((await remote(app, '/api/sessions/s1/continue', { method: 'POST', body: { prompt: 'x' } })).status).not.toBe(403);
    expect((await remote(app, '/api/sessions/s1/cancel', { method: 'POST' })).status).not.toBe(403);
  });

  it('with ACC_REMOTE_FULL=1 lets a device undo an ordinary setting and tighten a risky one, never loosen it', async () => {
    const full = makeApp(remoteEnv({ ACC_REMOTE_FULL: '1' }));
    expect((await remote(full, '/api/settings/ACC_MAX_RUNNING_SESSIONS', { method: 'PUT', body: { value: '7' } })).status).toBe(200);
    expect((await remote(full, '/api/settings/ACC_MAX_RUNNING_SESSIONS', { method: 'DELETE', body: {} })).status).toBe(200);
    expect((await full.json('/api/settings/ACC_DATA_GUARD', { method: 'PUT', body: { value: '0', confirmDangerous: true } })).status).toBe(200);
    expect((await remote(full, '/api/settings/ACC_DATA_GUARD', { method: 'PUT', body: { value: '1' } })).status).toBe(200);
    expect(full.config.dataGuard).toBe(true);
    expect((await remote(full, '/api/settings/ACC_DATA_GUARD', { method: 'PUT', body: { value: '0' } })).status).toBe(409);
    expect((await remote(full, '/api/settings/ACC_DATA_GUARD', { method: 'PUT', body: { value: '0', confirmDangerous: true } })).status).toBe(403);
    expect(full.config.dataGuard).toBe(true);
  });

  it('refuses every write that is not on the allowlist, schedules included, unless ACC_REMOTE_FULL=1', async () => {
    const app = makeApp(remoteEnv());
    const full = makeApp(remoteEnv({ ACC_REMOTE_FULL: '1' }));
    const writes: [string, string, unknown?][] = [
      ['POST', '/api/schedules', { name: 'x' }], ['POST', '/api/schedules/s1/run'], ['PATCH', '/api/schedules/s1', { enabled: false }], ['DELETE', '/api/schedules/s1'],
      ['POST', '/api/projects', { name: 'From the phone' }], ['POST', '/api/projects/discover', {}], ['POST', '/api/memory/entries', { text: 'x' }],
      ['POST', '/api/executor/s1/run', {}], ['POST', '/api/executor/mcp-check', {}], ['POST', '/api/projects/p1/tools/memory-recall', {}],
      ['POST', '/api/mcp/catalog', {}], ['POST', '/api/plans/p1/approve'], ['PUT', '/api/projects/p1/skills/s', {}], ['POST', '/api/sessions', { projectId: 'p1' }],
    ];
    for (const [method, path, body] of writes) {
      const r = await remote(app, path, { method, body });
      expect(r.status, `${method} ${path}`).toBe(403);
      expect(((await r.json()) as { error: string }).error).toContain('is not allowed from a remote device');
      expect((await remote(full, path, { method, body })).status, `${method} ${path} full`).not.toBe(403);
    }
    for (const path of ['/api/projects', '/api/schedules']) expect((await remote(app, path)).status, path).toBe(200);
    expect((await remote(app, '/api/projects', { method: 'HEAD' })).status).not.toBe(403);
  });

  it('lets a route read the body a body-dependent rule already looked at', async () => {
    const app = makeApp(remoteEnv());
    const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Before' } })).body.project;
    expect((await remote(app, `/api/projects/${p.id}`, { method: 'PATCH', body: { name: 'After' } })).status).toBe(403);
    expect(app.registry.get(p.id)).toMatchObject({ name: 'Before' });
    const cont = await remote(app, `/api/sessions/nope/continue`, { method: 'POST', body: { prompt: 'go on' } });
    expect(cont.status).toBe(404);
  });

  it('cannot reach a refused change through another spelling of its path', async () => {
    const app = makeApp(remoteEnv());
    const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Keep' } })).body.project;
    for (const variant of [`/api/projects/${p.id}/`, `//api/projects/${p.id}`, `/api//projects/${p.id}`, `/API/projects/${p.id}`, `/api/projects/${p.id}?x=1`, `/api/./projects/${p.id}`, `/api/projects/x/../${p.id}`, `/%61pi/projects/${p.id}`, `/api/project%73/${p.id}`]) {
      const r = await remote(app, variant, { method: 'DELETE' });
      expect(app.registry.get(p.id), `${variant} -> ${r.status}`).toBeDefined();
    }
  });

  it('logs access once per person per window, and every denial', async () => {
    const app = makeApp(remoteEnv());
    for (let n = 0; n < 3; n++) await remote(app, '/api/projects');
    await remote(app, '/api/projects', { login: BOB });
    await remote(app, '/api/projects', { login: BOB });
    for (let n = 0; n < 2; n++) await remote(app, '/api/projects/p1', { method: 'DELETE' });
    const rows = remoteRows(app);
    expect(rows.filter((r) => r.action === 'remote access').map((r) => r.detail)).toEqual([`${ALICE} via ${HOST}`, `${BOB} via ${HOST}`]);
    expect(rows.filter((r) => r.action === 'remote request denied')).toHaveLength(2);

    const eager = makeApp(remoteEnv({ ACC_REMOTE_AUDIT_MS: '1' }));
    await remote(eager, '/api/projects');
    const paired = remoteRows(eager).filter((r) => r.action === 'remote access').length;
    for (let n = 0; n < 3; n++) { await new Promise((r) => setTimeout(r, 5)); await remote(eager, '/api/projects'); }
    expect(remoteRows(eager).filter((r) => r.action === 'remote access')).toHaveLength(paired + 3);
  });
});

describe('loopback with remote access on', () => {
  it('works as before, and a rebinding Host is still refused', async () => {
    const app = makeApp(remoteEnv());
    const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Local' } })).body.project;
    expect((await app.json(`/api/projects/${p.id}`, { method: 'PATCH', body: { confirmDangerous: true, approvalPolicy: { shell: 'allow-logged' } } })).status).toBe(200);
    expect((await app.json(`/api/projects/${p.id}`, { method: 'DELETE' })).status).toBe(200);
    expect(remoteRows(app)).toEqual([]);

    // serve forwards the Host its client sent, so a forwarded request that calls itself local is refused, page included.
    for (const headers of [{ 'x-forwarded-host': '127.0.0.1' } as Record<string, string>, { 'x-forwarded-for': '100.64.0.7', [TAILSCALE_LOGIN_HEADER]: ALICE }, { [TAILSCALE_FUNNEL_HEADER]: '?1' }, { forwarded: 'for=100.64.0.7' }]) {
      expect((await app.request('/api/projects', { headers, token: null })).status, JSON.stringify(headers)).toBe(403);
      expect((await app.request('/', { headers, token: null })).status, JSON.stringify(headers)).toBe(403);
    }
    expect(remoteRows(app).every((r) => r.action === 'remote request denied' && /must name one of ACC_REMOTE_HOSTS/.test(r.detail))).toBe(true);
    expect(remoteRows(app)).toHaveLength(8);

    for (const host of ['evil.example.com', `${HOST}.evil.example.com`, `evil.${HOST}`, `${HOST}:443`, '127.0.0.1:1', 'localhost', '']) {
      expect((await app.request('/api/projects', { headers: { host, [TAILSCALE_LOGIN_HEADER]: ALICE }, token: null })).status, host).toBe(403);
    }
    // No spelling of an API path reaches its data without the token.
    for (const variant of ['//api/projects', '/api//projects', '/%61pi/projects', '/api/projects/', '/api%2fprojects', '/./api/projects']) {
      const r = await app.request(variant, { token: null });
      expect(await r.text(), variant).not.toContain('"projects"');
    }
    const off = makeApp();
    expect((await off.request('/api/projects', { headers: { host: HOST, [TAILSCALE_LOGIN_HEADER]: ALICE }, token: null })).status).toBe(403);
  });
});
