import type { SpawnedProcess, SpawnOptions } from '@anthropic-ai/claude-agent-sdk';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IsolationCheck, ProjectIsolation, ProviderMode, RuntimeSandbox, SandboxStatus } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { networkEntry, type NetworkEntry } from '../../shared/net-guard/index.ts';
import type { McpLaunch, SandboxPrep, TurnSandbox } from '../sessions/index.ts';
import { decide, gateMode, SandboxRefusal } from './decision.ts';
import { windowsCommandLine, SandboxedProcess, type MxcModule } from './mxc-process.ts';
import { blockedHooks, isolatedProjectSettings, isolatedUserSettings } from './hooks.ts';
import { codexProfile, linkedGitPaths, openGit, withoutGitMaintenance, HARNESS_STATE_DIR, mxcFilesystem, mxcNetwork, otherProjectPaths, sandboxDenyPaths } from './policy.ts';
import { nugetHoldsSecrets } from './nuget.ts';
import { registeredPythons, STORE_APPS, toolchainReadPaths } from './toolchains.ts';

// Read by the harness kit: set (no Docker opened for the project), it skips the checks marked host-only and says they run on the host gate.
export const HOST_ONLY_SKIP_ENV = 'HARNESS_ISOLATED';

type Settings = Pick<Config, 'homeSecretPaths' | 'agentSandbox' | 'agentSandboxScope' | 'agentSandboxUnattendedOptOut' | 'agentSandboxUnattendedRequiredFrom' | 'agentSandboxPwshDir' | 'agentSandboxWindowsPowerShell' | 'agentSandboxReadPaths' | 'agentSandboxWritePaths' | 'agentSandboxDenyPaths' | 'agentSandboxDenyTools' | 'agentSandboxPrivateNetwork' | 'agentSandboxProbeMs' | 'agentSandboxClaudeDir' | 'agentSandboxDockerPaths' | 'agentSandboxToolchains' | 'agentSandboxRegistryMs' | 'agentSandboxRegistryKeepMs' | 'agentSandboxEnv' | 'agentSandboxNugetDir' | 'codexWorkspaceNetwork' | 'executorReadOnlyModes' | 'fileLimitChars' | 'port' | 'runnerAdminPort' | 'browserLiveDir' | 'browserProfilesDir'>;
export interface ProjectReach { id: string; path: string; isolation?: ProjectIsolation }
export interface SandboxDeps { dataDir: string; appRoot: string; load: () => Promise<MxcModule | null>; codex: () => Promise<RuntimeSandbox>; platform?: NodeJS.Platform; now?: () => number; exists?: (file: string) => boolean; projects?: () => ProjectReach[]; pythons?: () => Promise<string[]> }

function branchFiles(dir: string): string[] {
  try { return fs.readdirSync(dir, { withFileTypes: true, recursive: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name)); } catch { return []; }
}

const NAMES: Record<string, string> = { claude: 'Claude Code', codex: 'Codex' };
const unavailable = (reason: string): RuntimeSandbox => ({ available: false, backend: null, reason });

export class AgentSandbox {
  private readonly cfg: Settings;
  private readonly deps: SandboxDeps;
  private readonly seen = new Map<string, { at: number; value: RuntimeSandbox }>();
  private pythonsRead: { at: number; value: Promise<string[]> } | null = null;

  constructor(cfg: Settings, deps: SandboxDeps) { this.cfg = cfg; this.deps = deps; }

  private async mxcAvailability(): Promise<RuntimeSandbox> {
    if ((this.deps.platform ?? process.platform) !== 'win32') return unavailable('Microsoft Execution Containers run on Windows only, and this computer is not running Windows.');
    const mxc = await this.deps.load();
    if (!mxc) return unavailable('The Microsoft Execution Containers package (@microsoft/mxc-sdk) is not installed.');
    const support = mxc.getPlatformSupport();
    if (!support.isSupported || !support.availableMethods?.includes('processcontainer')) return unavailable(`This Windows build has no process container${support.reason ? `: ${support.reason}` : '.'}`);
    try {
      const probed = await mxc.probe({ command: 'cmd', ...this.requestParts({ root: this.deps.appRoot, files: [], mcpServers: [] }) });
      if (probed.error || !probed.tier) return unavailable(`The process container cannot serve ERZA's policy: ${probed.error ?? 'no tier reported'}.`);
      if (probed.probes?.baseContainerSupportsDenyPaths === false) return unavailable('This Windows build cannot deny a folder to a container.');
      return { available: true, backend: 'mxc', reason: '' };
    } catch (e) { return unavailable(`The process container could not be checked: ${e instanceof Error ? e.message : String(e)}`); }
  }

  private nugetLocked(p: string): boolean {
    const dir = this.cfg.agentSandboxNugetDir;
    return !!dir && path.resolve(p).toLowerCase() === path.resolve(dir).toLowerCase() && nugetHoldsSecrets(dir);
  }

  // others: the other registered projects, denied again in case one sits inside a folder this project opened.
  private requestParts(input: { root: string; files: string[]; mcpServers: McpLaunch[]; isolation?: ProjectIsolation; others?: string[]; toolchains?: string[]; proxyOnly?: boolean }) {
    const iso = input.isolation;
    const git = linkedGitPaths(input.root, (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } }, branchFiles);
    const write = [...this.cfg.agentSandboxWritePaths, ...(iso?.writePaths ?? []), ...git.write];
    for (const dir of git.write) { try { fs.mkdirSync(dir, { recursive: true }); } catch { /* a folder the commit needs may then stay closed */ } }
    const files = mxcFilesystem({
      root: input.root, dataDir: this.deps.dataDir, files: input.files, mcpServers: input.mcpServers,
      read: [...this.cfg.agentSandboxReadPaths.filter((p) => !this.nugetLocked(p)), ...(input.toolchains ?? []), this.deps.appRoot, ...(iso?.readPaths ?? []), ...git.read], write,
      deny: [...this.denyPaths(write, true), ...git.deny, ...openGit(input.others ?? [], git.read[0], (dir) => { try { return fs.readdirSync(dir); } catch { return []; } })], privateNetwork: this.cfg.agentSandboxPrivateNetwork,
    });
    const { enumeratePaths, ...filesystem } = files;
    // A pipe or socket has no drive to enumerate, so it joins after the enumerated roots are taken.
    if (iso?.docker) filesystem.readwritePaths = [...filesystem.readwritePaths, ...this.cfg.agentSandboxDockerPaths];
    return {
      filesystem,
      network: mxcNetwork(this.cfg.agentSandboxPrivateNetwork, this.opened(iso), [this.cfg.port, this.cfg.runnerAdminPort], input.proxyOnly),
      ui: { disable: false, clipboard: 'none', allowInputInjection: false },
      containment: { type: 'processcontainer', config: { filesystem: { enumeratePaths } } },
    };
  }

  // Reachable from the container without the proxy: this computer (ERZA's own port too, for its MCP bridge) and the private addresses opened.
  private direct(iso: ProjectIsolation | undefined): string[] {
    if (this.cfg.agentSandboxPrivateNetwork) return ['this computer, ERZA included', 'the local network'];
    return ['this computer, ERZA included', ...this.opened(iso).map((e) => (e.port ? `${e.cidr}:${e.port}` : e.cidr))];
  }

  private opened(iso: ProjectIsolation | undefined): NetworkEntry[] {
    return (iso?.privateNetwork ?? []).map(networkEntry).filter((e): e is NetworkEntry => typeof e !== 'string');
  }

  // Codex reads the whole disk otherwise, and with network on it could send another project out.
  private otherProjects(root: string, projectId: string | undefined): string[] {
    const exists = this.deps.exists ?? fs.existsSync;
    return otherProjectPaths(root, (this.deps.projects?.() ?? []).filter((p) => p.id !== projectId).map((p) => p.path)).filter((p) => exists(p));
  }

  private isolationOf(projectId: string | undefined): ProjectIsolation | undefined {
    return projectId ? this.deps.projects?.().find((p) => p.id === projectId)?.isolation : undefined;
  }

  // A container refuses to start over a denied path that is missing (0x80070003), and a missing sign-in has nothing to read.
  private denyPaths(runtimeOwn: string[] = [], container = false): string[] {
    const exists = this.deps.exists ?? fs.existsSync;
    const deny = sandboxDenyPaths({ dataDir: this.deps.dataDir, appRoot: this.deps.appRoot, secrets: this.cfg.homeSecretPaths.filter((p) => exists(p)), extra: [...this.cfg.agentSandboxDenyPaths, this.cfg.browserLiveDir, this.cfg.browserProfilesDir], runtimeOwn });
    return container ? deny.filter((p) => p === this.deps.dataDir || exists(p)) : deny;
  }

  private async availability(runtime: 'claude' | 'codex'): Promise<RuntimeSandbox> {
    const now = (this.deps.now ?? Date.now)();
    const held = this.seen.get(runtime);
    if (held && now - held.at < this.cfg.agentSandboxProbeMs) return held.value;
    const value = runtime === 'claude' ? await this.mxcAvailability() : await this.deps.codex().catch((e: unknown) => unavailable(`Codex's sandbox could not be checked: ${e instanceof Error ? e.message : String(e)}`));
    this.seen.set(runtime, { at: now, value });
    return value;
  }

  // The registry is read again only after the kept time, not at every start.
  private pythons(): Promise<string[]> {
    const now = (this.deps.now ?? Date.now)();
    if (!this.pythonsRead || now - this.pythonsRead.at >= this.cfg.agentSandboxRegistryKeepMs) {
      this.pythonsRead = { at: now, value: (this.deps.pythons ?? (() => registeredPythons(this.cfg.agentSandboxRegistryMs)))() };
    }
    return this.pythonsRead.value;
  }

  // From this local date on, the opt-out no longer lets an unattended run that writes start without the sandbox.
  private unattendedRequired(): boolean {
    return (this.deps.now ?? Date.now)() >= new Date(`${this.cfg.agentSandboxUnattendedRequiredFrom}T00:00:00`).getTime();
  }

  private head() {
    return { mode: this.cfg.agentSandbox, scope: this.cfg.agentSandboxScope, unattendedRequiredFrom: this.cfg.agentSandboxUnattendedRequiredFrom, unattendedRequired: this.unattendedRequired() };
  }

  async status(): Promise<SandboxStatus> {
    const [claude, codex] = await Promise.all([this.availability('claude'), this.availability('codex')]);
    return { ...this.head(), claude, codex };
  }

  // The last reading, for a screen that cannot wait; null before the first one.
  last(): SandboxStatus | null {
    const claude = this.seen.get('claude')?.value;
    const codex = this.seen.get('codex')?.value;
    return claude && codex ? { ...this.head(), claude, codex } : null;
  }

  private covers(mode: ProviderMode, risky: boolean, unattended: boolean): boolean {
    return this.cfg.agentSandbox === 'required' || this.cfg.agentSandboxScope === 'all' || risky || unattended || mode.dangerous === true || mode.needsSandbox === true;
  }

  // Whether an attended session would start isolated, and which of its hooks would then fail and stop its turns.
  async check(runtime: string, input: { root: string; mode: ProviderMode }): Promise<IsolationCheck> {
    if (runtime !== 'claude' || !this.covers(input.mode, false, false) || this.cfg.agentSandbox === 'off' || !(await this.availability('claude')).available) return { isolate: false, hooks: [] };
    return { isolate: true, hooks: blockedHooks(this.cfg.agentSandboxClaudeDir, input.root, this.cfg.fileLimitChars, this.deps.exists ?? fs.existsSync) };
  }

  prepare: SandboxPrep = async (runtime, { root, projectId, mode, mcpServers, risky = false, unattended = false, strict = false, withoutIsolation = false, egress }) => {
    if (runtime !== 'claude' && runtime !== 'codex') return null;
    const name = NAMES[runtime];
    if (!this.covers(mode, risky, unattended)) return { stamp: { mode: this.cfg.agentSandbox, active: false, backend: null, quiet: true, note: 'Not sandboxed: the agent sandbox covers risky and unattended sessions only (ACC_AGENT_SANDBOX_SCOPE).' } };
    if (withoutIsolation) {
      if (unattended || strict) throw new SandboxRefusal(`${name} was not started: only an attended session you start yourself runs without isolation.`);
      gateMode(this.cfg.agentSandbox, mode, name, false);
      if (this.cfg.agentSandbox === 'required') throw new SandboxRefusal(`${name} was not started: isolation is required (ACC_AGENT_SANDBOX=required), so no session runs without it.`);
      return { stamp: { mode: this.cfg.agentSandbox, active: false, backend: null, chosen: true, note: "Not isolated (your choice): you started this session without isolation because its hooks cannot run inside it, so a script it runs can read ERZA's keys and data." } };
    }
    const found = this.cfg.agentSandbox === 'off' ? unavailable('The agent sandbox is off.') : await this.availability(runtime);
    gateMode(this.cfg.agentSandbox, mode, name, found.available);
    const verdict = decide(this.cfg.agentSandbox, name, found, mode);
    if (!verdict.use && strict) throw new SandboxRefusal(`${name} was not started: this session moved into a mode that acts without asking, and the sandbox is not available to hold it. ${verdict.stamp.note}`);
    const readOnly = this.cfg.executorReadOnlyModes.includes(mode.value) && !mode.dangerous && !mode.needsSandbox;
    if (!verdict.use && unattended && !readOnly) {
      if (this.unattendedRequired()) throw new SandboxRefusal(`${name} was not started: since ${this.cfg.agentSandboxUnattendedRequiredFrom} an unattended run that can change files starts only inside the sandbox (ACC_AGENT_SANDBOX_UNATTENDED_REQUIRED_FROM). Run it read-only, or start it yourself. ${verdict.stamp.note}`);
      if (!this.cfg.agentSandboxUnattendedOptOut) throw new SandboxRefusal(`${name} was not started: an unattended run that can change files does not start without the sandbox unless you allow it (ACC_AGENT_SANDBOX_UNATTENDED_OPTOUT=1). ${verdict.stamp.note}`);
    }
    if (!verdict.use) return { stamp: verdict.stamp };
    const isolation = this.isolationOf(projectId);
    if (runtime === 'codex') return { stamp: verdict.stamp, codex: { config: codexProfile({ mode: mode.needsSandbox ? 'workspace-write' : mode.value, deny: [...this.denyPaths(), ...this.otherProjects(root, projectId)], network: isolation?.codexNetwork ?? this.cfg.codexWorkspaceNetwork, write: [...(isolation?.writePaths ?? []), ...(isolation?.docker ? this.cfg.agentSandboxDockerPaths : [])], ...(egress ? { domains: egress } : {}) }) } };
    const mxc = await this.deps.load();
    if (!mxc) {
      if (this.cfg.agentSandbox === 'required' || unattended || mode.dangerous === true) throw new SandboxRefusal(`${name} was not started: the container package went missing, and this session may not run without the sandbox.`);
      return { stamp: { ...verdict.stamp, active: false, backend: null, note: 'Not sandboxed: the container package went missing.' } };
    }
    const exists = this.deps.exists ?? fs.existsSync;
    const pwsh = exists(path.join(this.cfg.agentSandboxPwshDir, 'pwsh.exe')) ? this.cfg.agentSandboxPwshDir : null;
    const noBash = this.cfg.agentSandboxDenyTools.includes('Bash');
    // shortcut: the PowerShell tool reports exit code 5 after every command inside the container (seen 2026-11-26, Claude Code
    // 2.1.322; the wrapper itself exits 0 there), so the agent is told to read the real code; drop this once that is fixed.
    const plainNote = noBash ? ' Read files with the Read, Grep and Glob tools, and keep each command one plain command with fixed arguments: ERZA cannot read a command built from variables or loops, and refuses it in a run nobody watches.' : '';
    // MSBuild worker nodes talk over named pipes the container refuses (same cause as the compiler server below): a parallel build fails with no error (seen 2026-11-27, .NET SDK 10.0.401).
    const dotnetNote = noBash ? ' Run dotnet build and dotnet test with -m:1: parallel MSBuild workers stop silently at restore in this sandbox.' : '';
    const exitNote = noBash ? ' Inside this sandbox the tool shows "Exit code 5" even after a command that worked, so judge a command by its output, and when the exit code matters end the command with ; "EXIT=$LASTEXITCODE" and read that line.' : '';
    const hostOnlyNote = isolation?.docker ? '' : ' Docker is not available here: a check the kit marks host-only (accept_host in a task contract, "hostOnly": true in scopes.json) is skipped in this sandbox and runs on the host gate after the card. Do not run it yourself, and do not try Docker or Testcontainers tests.';
    const instructions = `This session runs inside an OS sandbox: you can write only in this project and cannot read ERZA's data folder.${hostOnlyNote} ${noBash ? 'The Bash tool is unavailable; use the PowerShell tool for commands' + (pwsh ? ' (PowerShell 7).' : ' (Windows PowerShell 5.1 syntax).') + plainNote + dotnetNote + exitNote : ''}`.trim();
    const pythons = await this.pythons();
    const powershell = pwsh ? { program: path.join(pwsh, 'pwsh.exe'), windows: false } : { program: this.cfg.agentSandboxWindowsPowerShell, windows: true };
    const projectSettings = isolatedProjectSettings(root, powershell, this.cfg.fileLimitChars, exists);
    const userSettings = isolatedUserSettings(this.cfg.agentSandboxClaudeDir, this.cfg.fileLimitChars);
    return { stamp: verdict.stamp, claude: { instructions, disallowedTools: this.cfg.agentSandboxDenyTools, projectSettings, userSettings, spawn: (options, hooks) => this.start(mxc, options, { root, mcpServers, files: hooks.files, pwsh, isolation, others: this.otherProjects(root, projectId), pythons, proxyOnly: !!egress }, hooks) }, ...(egress ? { direct: this.direct(isolation) } : {}) } satisfies TurnSandbox;
  };

  private start(mxc: MxcModule, options: SpawnOptions, input: { root: string; mcpServers: McpLaunch[]; files: string[]; pwsh: string | null; isolation?: ProjectIsolation; others: string[]; pythons: string[]; proxyOnly: boolean }, hooks: { onStderr: (text: string) => void; onPid: (pid: number) => void }): SpawnedProcess {
    const environment = Object.fromEntries(Object.entries(options.env).filter((e): e is [string, string] => e[1] !== undefined));
    // Claude Code turns its PowerShell tool off along with Bash unless told otherwise, which would leave no shell at all.
    if (this.cfg.agentSandboxDenyTools.includes('Bash')) environment.CLAUDE_CODE_USE_POWERSHELL_TOOL = '1';
    withoutGitMaintenance(environment);
    if (!input.isolation?.docker) environment[HOST_ONLY_SKIP_ENV] = '1';
    // Its shell tools record the working folder in their temp folder after each command, and the host's temp is shut here;
    // Claude Code's own folder is writable inside, and it makes the folder itself.
    environment.CLAUDE_CODE_TMPDIR = path.join(this.cfg.agentSandboxClaudeDir, 'tmp');
    // Inside the container .NET resolves NuGet's caches to the container's own folder, which it may not write: point them
    // at the host caches the sandbox opens, or restore fails on its vulnerability check (NU1900, seen 2026-11-26).
    const opened = (dir: string) => this.cfg.agentSandboxWritePaths.find((p) => p.toLowerCase().endsWith(`${path.sep}nuget${path.sep}${dir}`));
    const http = opened('v3-cache'), plugins = opened('plugins-cache');
    if (http) environment.NUGET_HTTP_CACHE_PATH ??= http;
    if (plugins) environment.NUGET_PLUGINS_CACHE_PATH ??= plugins;
    // .NET pipes are current-user-only, which the container's token cannot open, so VBCSCompiler never answers and each compile first tries to start one; the session's own value wins.
    for (const [name, value] of Object.entries(this.cfg.agentSandboxEnv)) if (!Object.keys(environment).some((k) => k.toLowerCase() === name.toLowerCase())) environment[name] = value;
    const search = Object.keys(environment).find((k) => k.toLowerCase() === 'path');
    if (search) environment[search] = [...(input.pwsh ? [input.pwsh] : []), ...environment[search].split(path.delimiter).filter((p) => !STORE_APPS.test(p))].join(path.delimiter);
    const toolchains = toolchainReadPaths({ env: search ? environment : process.env, tools: this.cfg.agentSandboxToolchains, home: os.homedir(), registered: input.pythons, exists: this.deps.exists });
    const child = new SandboxedProcess(mxc.spawn({ command: windowsCommandLine(options.command, options.args), ...(options.cwd ? { workingDirectory: options.cwd } : {}), environment, inheritDefaultEnvironment: true, ...this.requestParts({ ...input, toolchains, files: input.pwsh ? [...input.files, input.pwsh] : input.files }) }));
    child.stderr.on('data', (data: Buffer) => hooks.onStderr(data.toString()));
    child.once('spawn', () => { if (child.pid) hooks.onPid(child.pid); });
    options.signal?.addEventListener('abort', () => child.kill(), { once: true });
    return child;
  }
}
