import type { Context } from 'hono';
import type { Audit } from './audit.ts';
import type { Config } from './config.ts';

// `tailscale serve` sets these from the tailnet peer and strips any copy the client sent; Funnel traffic carries no login.
export const TAILSCALE_LOGIN_HEADER = 'tailscale-user-login';
export const TAILSCALE_FUNNEL_HEADER = 'tailscale-funnel-request';
// What tailscale serve, or any reverse proxy, puts on a request it forwards; a browser or the CLI on this computer sends none.
const FORWARDED_HEADERS = ['x-forwarded-host', 'x-forwarded-for', 'x-forwarded-proto', 'forwarded', TAILSCALE_LOGIN_HEADER, TAILSCALE_FUNNEL_HEADER, 'tailscale-user-name', 'tailscale-user-profile-pic', 'tailscale-headers-info'];

// A request that came by a remote host name or through a proxy; a browser or the CLI on this computer is neither.
export function viaRemote(c: Context, config: Config): boolean {
  const host = c.req.header('host')?.toLowerCase();
  return (host !== undefined && config.remoteHosts.includes(host)) || FORWARDED_HEADERS.some((h) => c.req.header(h) !== undefined);
}

// What a rule may ask the bridge beyond the request itself.
export interface RemoteFacts { leadsTeam: (sessionId: string) => boolean; flaggedApproval: (sessionId: string, approvalId: string) => boolean }
interface RemoteDenial { method: string; path: RegExp; when?: (body: Record<string, unknown>, facts: RemoteFacts, match: RegExpExecArray) => boolean; what: string }

const param = (raw: string | undefined) => { try { return decodeURIComponent(raw ?? ''); } catch { return raw ?? ''; } };

// The only writes a remote device may make without ACC_REMOTE_FULL=1: answering and steering sessions, and view-only chores. Everything else non-GET is refused.
export const REMOTE_ALLOWED: readonly { method: string; path: RegExp }[] = [
  { method: 'POST', path: /^\/api\/sessions\/[^/]+\/approvals\/[^/]+$/ },
  { method: 'POST', path: /^\/api\/sessions\/[^/]+\/continue$/ },
  { method: 'POST', path: /^\/api\/sessions\/[^/]+\/cancel$/ },
  { method: 'POST', path: /^\/api\/documents\/search$/ },
  { method: 'POST', path: /^\/api\/inbox\/dismiss$/ },
  { method: 'POST', path: /^\/api\/projects\/[^/]+\/comments\/message$/ },
];
const READ_METHODS = new Set(['GET', 'HEAD']);

// The writes the command line and the user-level tools make with the token file, and nothing else.
export const CLI_ALLOWED: readonly { method: string; path: RegExp }[] = [
  { method: 'POST', path: /^\/api\/pairing$/ },
  { method: 'POST', path: /^\/api\/projects$/ },
  { method: 'POST', path: /^\/api\/personal$/ },
  { method: 'POST', path: /^\/api\/sessions$/ },
  { method: 'POST', path: /^\/api\/sessions\/[^/]+\/(continue|cancel)$/ },
  { method: 'POST', path: /^\/api\/schedules\/[^/]+\/run$/ },
  { method: 'POST', path: /^\/api\/mcp\/connections\/[^/]+\/test$/ },
  { method: 'POST', path: /^\/api\/memory\/proposed$/ },
  { method: 'PUT', path: /^\/api\/projects\/[^/]+\/skills\/[^/]+$/ },
  { method: 'POST', path: /^\/api\/lifecycle\/(stop|update|restart|structured-dump)$/ },
  { method: 'POST', path: /^\/api\/user-tools\// },
];
// Widening changes the command line still makes: registering a folder, update and restart.
const CLI_KEPT = new Set(['Registering a folder as a project', 'Updating or restarting ERZA']);

// Changes that widen what agents may do or reach; remotely they need ACC_REMOTE_FULL=1. They also narrow the allowed routes above.
export const REMOTE_DENIED: readonly RemoteDenial[] = [
  { method: 'PATCH', path: /^\/api\/projects\/[^/]+$/, when: (b) => b.approvalPolicy !== undefined, what: 'Changing an approval policy' },
  { method: 'POST', path: /^\/api\/projects\/[^/]+\/command-rules$/, what: 'Adding a command rule' },
  { method: 'DELETE', path: /^\/api\/projects\/[^/]+\/command-rules\/[^/]+$/, what: 'Removing a command rule' },
  { method: 'POST', path: /^\/api\/sessions\/[^/]+\/approvals\/[^/]+$/, when: (b) => b.decision === 'allow-always', what: 'Always allowing a command from its approval' },
  { method: 'POST', path: /^\/api\/sessions\/([^/]+)\/approvals\/([^/]+)$/, when: (b, facts, m) => b.decision !== 'deny' && facts.flaggedApproval(param(m[1]), param(m[2])), what: 'Allowing a command ERZA flagged as dangerous' },
  { method: 'PATCH', path: /^\/api\/projects\/[^/]+$/, when: (b) => b.trustedScripts === true, what: 'Trusting a project for agent scripts' },
  { method: 'PATCH', path: /^\/api\/projects\/[^/]+$/, when: (b) => b.fullAccess === true, what: 'Allowing Codex full access' },
  { method: 'PATCH', path: /^\/api\/projects\/[^/]+$/, when: (b) => b.unattendedWait !== undefined, what: 'Letting requests in unattended runs wait for you' },
  { method: 'PATCH', path: /^\/api\/projects\/[^/]+$/, when: (b) => b.runUnreadable === true, what: 'Letting bypass mode run commands ERZA cannot read' },
  { method: 'PATCH', path: /^\/api\/projects\/[^/]+$/, when: (b) => b.privateHosts !== undefined, what: 'Letting a project reach a private address' },
  { method: 'PATCH', path: /^\/api\/projects\/[^/]+$/, when: (b) => b.isolation !== undefined, what: "Changing a project's agent isolation" },
  { method: 'PATCH', path: /^\/api\/projects\/[^/]+$/, when: (b) => b.unattendedAllow !== undefined, what: "Changing a project's unattended commands" },
  { method: 'PATCH', path: /^\/api\/projects\/[^/]+$/, when: (b) => b.autonomy === 'auto' || b.autonomy === 'bypass', what: "Letting a project's agents work without asking" },
  { method: 'PATCH', path: /^\/api\/projects\/[^/]+$/, when: (b) => b.hostChecks === true, what: "Running a project's own tests on this computer outside the sandbox" },
  { method: 'PATCH', path: /^\/api\/projects\/[^/]+$/, when: (b) => b.openStaged === true, what: 'Letting ERZA open staged kit tasks by committing to the project' },
  { method: 'PATCH', path: /^\/api\/projects\/[^/]+$/, when: (b) => b.keepRuntimeMcp === true, what: "Keeping the runtime's own MCP servers" },
  { method: 'PATCH', path: /^\/api\/projects\/[^/]+$/, when: (b) => !!b.triggers && typeof b.triggers === 'object' && Object.values(b.triggers).includes(true), what: 'Letting a project take webhooks or schedules every few minutes' },
  // A registered folder is one agents may then work in; a new general project gets a fresh empty one.
  { method: 'POST', path: /^\/api\/projects$/, when: (b) => b.path !== undefined, what: 'Registering a folder as a project' },
  { method: 'DELETE', path: /^\/api\/projects\/[^/]+$/, what: 'Removing a project' },
  // What a folder starts by itself is read on the computer; study mode off lets sessions load it again.
  { method: 'POST', path: /^\/api\/projects\/[^/]+\/runs\/accept$/, what: 'Accepting what a project folder starts by itself' },
  { method: 'PUT', path: /^\/api\/projects\/[^/]+\/runs\/study$/, when: (b) => b.on === false, what: 'Turning study mode off' },
  { method: 'POST', path: /^\/api\/projects\/[^/]+\/operations$/, when: (b) => b.op === 'install-kit' || b.op === 'update-kit' || b.op === 'replace-kit', what: 'Installing, updating or replacing the kit' },
  { method: 'POST', path: /^\/api\/projects\/[^/]+\/operations$/, when: (b) => b.op === 'verify-execute' || b.op === 'verify-full', what: "Running the project's verification gates" },
  // Agents read the kit's decisions and skills as instructions.
  { method: 'POST', path: /^\/api\/memory\/kit\/[^/]+\/decisions$/, what: 'Writing a kit decision' },
  { method: 'POST', path: /^\/api\/sessions\/[^/]+\/data-labels\/[^/]+\/clear$/, what: 'Allowing a session to send data it saw again' },
  { method: 'POST', path: /^\/api\/skills\/merge\/draft$/, what: 'Drafting a merged skill' },
  { method: 'POST', path: /^\/api\/skills\/merge\/[^/]+\/save$/, what: 'Saving a merged skill' },
  { method: 'POST', path: /^\/api\/sessions\/[^/]+\/skill-draft$/, what: 'Drafting a skill from a session' },
  { method: 'POST', path: /^\/api\/mcp\/connections$/, what: 'Adding an MCP connection' },
  // It edits files in the home folder and Claude Code's own configuration.
  { method: 'POST', path: /^\/api\/user-harness\/(enable|disable)$/, what: 'Changing the user-level Claude Code setup' },
  { method: 'POST', path: /^\/api\/sessions$/, when: (b) => b.withoutIsolation === true, what: 'Running a session without isolation' },
  { method: 'POST', path: /^\/api\/sandbox\/hooks\/convert$/, what: 'Converting a user-level hook to PowerShell' },
  { method: 'DELETE', path: /^\/api\/mcp\/connections\/[^/]+$/, what: 'Removing an MCP connection' },
  { method: 'POST', path: /^\/api\/mcp\/connections\/[^/]+\/trust$/, what: 'Trusting an MCP connection' },
  { method: 'PUT', path: /^\/api\/projects\/[^/]+\/mcp\/[^/]+$/, what: 'Enabling an MCP connection for a project' },
  { method: 'POST', path: /^\/api\/projects\/[^/]+\/mcp\/[^/]+\/approve$/, what: 'Approving MCP tools' },
  { method: 'PUT', path: /^\/api\/projects\/[^/]+\/mcp\/[^/]+\/tools\/[^/]+$/, what: 'Changing an MCP tool rule' },
  { method: 'POST', path: /^\/api\/packs\/[^/]+\/(fetch|register)$/, what: 'Adding a pack' },
  { method: 'DELETE', path: /^\/api\/packs\/[^/]+$/, what: 'Removing a pack' },
  // A pack of your own makes ERZA fetch a repository the request names.
  { method: 'POST', path: /^\/api\/packs\/yours(\/|$)/, what: 'Making or updating a pack of your own' },
  { method: 'PATCH', path: /^\/api\/packs\/yours\//, what: 'Changing a pack of your own' },
  { method: 'DELETE', path: /^\/api\/packs\/yours\//, what: 'Deleting a pack of your own' },
  { method: 'PUT', path: /^\/api\/projects\/[^/]+\/limits$/, what: "Changing a project's limits" },
  { method: 'DELETE', path: /^\/api\/projects\/[^/]+\/limits\/[^/]+$/, what: "Resetting a project's limits" },
  { method: 'PUT', path: /^\/api\/personas\/[^/]+\/placement(\/[^/]+)?$/, what: 'Changing where a persona works' },
  { method: 'DELETE', path: /^\/api\/personas\/[^/]+\/placement\/[^/]+$/, what: "Resetting a persona's overlay" },
  { method: 'PUT', path: /^\/api\/connections\/[^/]+\/projects$/, what: 'Changing where an app account is usable' },
  { method: 'PUT', path: /^\/api\/models\/[^/]+$/, what: 'Changing model settings' },
  { method: 'POST', path: /^\/api\/models\/[^/]+\/consent$/, what: 'Giving model consent' },
  // A provider is where data and keys are sent.
  { method: 'POST', path: /^\/api\/providers$/, what: 'Adding an API provider' },
  { method: 'PUT', path: /^\/api\/providers\/[^/]+$/, what: 'Changing an API provider' },
  { method: 'DELETE', path: /^\/api\/providers\/[^/]+$/, what: 'Removing an API provider' },
  { method: 'PUT', path: /^\/api\/providers\/[^/]+\/key$/, what: 'Storing an API key' },
  { method: 'DELETE', path: /^\/api\/providers\/[^/]+\/key$/, what: 'Deleting a stored API key' },
  { method: 'POST', path: /^\/api\/providers\/[^/]+\/consent$/, what: 'Giving provider consent' },
  // Gigabytes onto this computer's disk.
  { method: 'POST', path: /^\/api\/providers\/[^/]+\/pull$/, what: 'Downloading a model' },
  // Makes this computer send a request to an address the caller names.
  { method: 'POST', path: /^\/api\/agents\/probe$/, what: 'Testing a model server' },
  { method: 'PATCH', path: /^\/api\/schedules\/[^/]+$/, when: (b) => b.enabled === true, what: 'Turning a schedule on' },
  { method: 'POST', path: /^\/api\/isolation\/sessions\/[^/]+\/(merge|discard)$/, what: 'Merging or discarding a separate copy' },
  { method: 'POST', path: /^\/api\/isolation\/orphans\/remove$/, what: 'Removing a leftover copy' },
  { method: 'POST', path: /^\/api\/projects\/[^/]+\/restore-points\/[^/]+\/restore$/, what: 'Going back to a restore point' },
  // The person's comments on files are written on the computer itself; reading them and composing a message stay allowed.
  { method: 'POST', path: /^\/api\/projects\/[^/]+\/comments$/, what: 'Writing a comment on a file' },
  { method: 'PATCH', path: /^\/api\/projects\/[^/]+\/comments\/[^/]+$/, what: 'Changing a comment on a file' },
  { method: 'DELETE', path: /^\/api\/projects\/[^/]+\/comments\/[^/]+$/, what: 'Removing a comment on a file' },
  { method: 'POST', path: /^\/api\/projects\/[^/]+\/comments\/message$/, when: (b) => b.hand === true, what: 'Marking comments as sent' },
  // It opens a window on the computer, not on the phone.
  { method: 'POST', path: /^\/api\/projects\/[^/]+\/artifact\/reveal$/, what: 'Showing a file in its folder' },
  { method: 'POST', path: /^\/api\/skills\/sources$/, what: 'Adding a skill folder' },
  { method: 'POST', path: /^\/api\/sessions$/, when: (b) => b.team != null, what: 'Starting a team run' },
  { method: 'POST', path: /^\/api\/sessions\/([^/]+)\/continue$/, when: (_b, facts, m) => facts.leadsTeam(param(m[1])), what: 'Continuing a team lead' },
  { method: 'POST', path: /^\/api\/projects\/[^/]+\/tools\/team\/delegate$/, what: 'Delegating team work' },
  { method: 'DELETE', path: /^\/api\/skills\/sources$/, what: 'Removing a skill folder' },
  // Someone's whole chat history.
  { method: 'POST', path: /^\/api\/memory\/import(\/preview)?$/, what: 'Importing a chat history' },
  { method: 'POST', path: /^\/api\/voice\/transcribe$/, what: 'Voice input' },
  { method: 'PUT', path: /^\/api\/memory\/cloud-proposals$/, when: (b) => b.on === true, what: 'Letting a cloud chat model read finished turns' },
  // A dangerous mode is refused without confirmDangerous, so the flag marks every request that could start one.
  { method: 'POST', path: /^\/api\/sessions(\/[^/]+\/(continue|handoff))?$/, when: (b) => b.confirmDangerous === true, what: 'Running a session with permissions bypassed' },
  { method: 'POST', path: /^\/api\/assistant\//, what: 'Using the quick assistant' },
  // A profile names a program to start, or an endpoint that receives the project's code.
  { method: 'POST', path: /^\/api\/agents\/profiles$/, what: 'Adding an agent profile' },
  { method: 'PUT', path: /^\/api\/agents\/profiles\/[^/]+$/, what: 'Changing an agent profile' },
  { method: 'DELETE', path: /^\/api\/agents\/profiles\/[^/]+$/, what: 'Removing an agent profile' },
  // A setting can raise a limit or make new chats bypass permissions.
  { method: 'PUT', path: /^\/api\/settings\/[^/]+$/, what: 'Changing a setting' },
  { method: 'DELETE', path: /^\/api\/settings\/[^/]+$/, what: 'Resetting a setting' },
  // A phone that can approve commands, a connected account, a service ERZA calls, a persona's limits, notes agents read, an installer that runs.
  { method: 'PUT', path: /^\/api\/approval-channels\/telegram\/token$/, what: 'Connecting a Telegram bot' },
  { method: 'POST', path: /^\/api\/approval-channels\/telegram\/pair$/, what: 'Pairing a phone to approve commands' },
  { method: 'POST', path: /^\/api\/connections$/, what: 'Connecting an app account' },
  { method: 'POST', path: /^\/api\/connections\/services$/, what: 'Adding a service definition' },
  { method: 'PUT', path: /^\/api\/connections\/apps\/[^/]+$/, what: "Changing an app's sign-in details" },
  { method: 'PUT', path: /^\/api\/personas\/[^/]+$/, what: "Changing a persona's profile, limits or budget" },
  { method: 'POST', path: /^\/api\/memory\/entries$/, what: 'Writing a memory entry' },
  { method: 'POST', path: /^\/api\/memory\/proposed\/accept-all$/, what: 'Accepting every proposed memory' },
  { method: 'POST', path: /^\/api\/setup\/install\/[^/]+$/, what: 'Installing a program' },
  { method: 'POST', path: /^\/api\/pairing\/revoke-all$/, what: 'Signing out every paired device' },
  // The route refuses it too, even with ACC_REMOTE_FULL=1: a restart that fails can be fixed only at the computer.
  { method: 'POST', path: /^\/api\/lifecycle\/(update|restart)$/, what: 'Updating or restarting ERZA' },
  { method: 'POST', path: /^\/api\/lifecycle\/structured-dump$/, what: 'Dumping the whole database' },
];

const HOST_NAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:\d{1,5})?$/;
const PUBLIC_MARKERS = ['funnel', 'public'];

export function remoteHosts(raw: string | undefined): string[] {
  const hosts = (raw ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  for (const h of hosts) {
    if (h.includes('*')) throw new Error(`ACC_REMOTE_HOSTS takes exact host names, no wildcards: '${h}'`);
    if (h.split(/[.:]/).some((label) => PUBLIC_MARKERS.includes(label))) throw new Error(`ACC_REMOTE_HOSTS entry '${h}' asks for public access; ERZA is reachable only inside your tailnet through 'tailscale serve', never Funnel.`);
    if (!HOST_NAME.test(h) || /^[\d.]+(:\d+)?$/.test(h) || h.startsWith('localhost')) throw new Error(`ACC_REMOTE_HOSTS entries must be host names like mybox.tailnet-name.ts.net, got '${h}'`);
  }
  return hosts;
}

// Tunnel host names for the public gate; exact names only, and never one of the tailnet hosts.
export function publicHosts(raw: string | undefined, remote: readonly string[]): string[] {
  const hosts = (raw ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  for (const h of hosts) {
    if (h.includes('*')) throw new Error(`ACC_PUBLIC_HOSTS takes exact host names, no wildcards: '${h}'`);
    if (!HOST_NAME.test(h) || /^[\d.]+(:\d+)?$/.test(h) || h.startsWith('localhost')) throw new Error(`ACC_PUBLIC_HOSTS entries must be host names like hooks.example.com, got '${h}'`);
    if (remote.includes(h)) throw new Error(`'${h}' is in both ACC_PUBLIC_HOSTS and ACC_REMOTE_HOSTS; a host is either a public tunnel or a tailnet address, never both.`);
  }
  return hosts;
}

// Several rules can match one route (a team run, a bypassed permission), so every match is checked.
async function deniedChange(c: Context, facts: RemoteFacts): Promise<RemoteDenial | undefined> {
  const rules = REMOTE_DENIED.filter((r) => r.method === c.req.method && r.path.test(c.req.path));
  const plain = rules.find((r) => !r.when);
  if (plain || !rules.length) return plain;
  // Hono caches the body, so the route reads the same text after this.
  const text = await c.req.text();
  try {
    const body: unknown = text ? JSON.parse(text) : {};
    if (!body || typeof body !== 'object') return rules[0];
    return rules.find((r) => r.when!(body as Record<string, unknown>, facts, r.path.exec(c.req.path)!));
  } catch {
    return rules[0];
  }
}

// Why the token file may not make this request, or null. Reads pass; a write needs to be listed and not widen what agents may reach.
export async function cliRefusal(c: Context, facts: RemoteFacts): Promise<string | null> {
  const method = c.req.method;
  if (READ_METHODS.has(method)) return null;
  const rule = await deniedChange(c, facts);
  if (CLI_ALLOWED.some((r) => r.method === method && r.path.test(c.req.path)) && (!rule || CLI_KEPT.has(rule.what))) return null;
  return `${rule?.what ?? `${method} ${c.req.path}`} is not allowed with the command line's token file. Do this in the ERZA page.`;
}

// For requests that name a remote host or were forwarded by a proxy: who is asking (Tailscale identity), may they, and may it be done from afar. Null lets it through.
export function remoteGate(config: Config, audit: Audit, facts: RemoteFacts): (c: Context) => Promise<Response | null> {
  const lastSeen = new Map<string, number>();
  return async (c) => {
    const host = c.req.header('host')?.toLowerCase();
    const named = host !== undefined && config.remoteHosts.includes(host);
    // serve picks its route by the TLS name and forwards whatever Host the client sent, so the Host alone does not say a request is local.
    const forwarded = FORWARDED_HEADERS.some((h) => c.req.header(h) !== undefined);
    if (!named && !forwarded) return null;
    const login = c.req.header(TAILSCALE_LOGIN_HEADER)?.trim().toLowerCase();
    const refuse = (reason: string) => {
      audit({ actor: 'person', area: 'remote', action: 'remote request denied', detail: `${login || 'no Tailscale identity'} via ${host}: ${c.req.method} ${c.req.path}. ${reason}`, outcome: 'denied' });
      return c.json({ error: reason }, 403);
    };
    if (!named) return refuse('A forwarded request must name one of ACC_REMOTE_HOSTS. On this computer, open ERZA at its local address.');
    if (c.req.header(TAILSCALE_FUNNEL_HEADER)) return refuse('Public Funnel traffic is never served. Use tailscale serve, which stays inside your tailnet.');
    if (!login) return refuse('Remote requests must come through tailscale serve from a signed-in tailnet device.');
    if (config.remoteUsers.length && !config.remoteUsers.includes(login)) return refuse(`${login} is not in ACC_REMOTE_USERS.`);
    if (!config.remoteFull) {
      const method = c.req.method;
      const rule = await deniedChange(c, facts);
      const listed = READ_METHODS.has(method) || REMOTE_ALLOWED.some((r) => r.method === method && r.path.test(c.req.path));
      if (rule || !listed) return refuse(`${rule?.what ?? `${method} ${c.req.path}`} is not allowed from a remote device. Do it on the computer itself, or set ACC_REMOTE_FULL=1.`);
    }
    const now = Date.now();
    if (now - (lastSeen.get(login) ?? -Infinity) >= config.remoteAuditMs) {
      lastSeen.set(login, now);
      audit({ actor: 'person', area: 'remote', action: 'remote access', detail: `${login} via ${host}`, outcome: 'allowed' });
    }
    return null;
  };
}
