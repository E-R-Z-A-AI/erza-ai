import fs from 'node:fs';
import path from 'node:path';
import type { ProjectKind, UserHarnessState, UserHarnessStatus } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { writeAtomic } from '../../shared/atomic-write.ts';
import { resolveExecutable } from '../../shared/executables.ts';
import { HttpError } from '../../shared/http.ts';
import { blockState, withBlock, withoutBlock } from './block.ts';
import type { RunCli } from './cli.ts';
import { addArgs, removeArgs, serverState } from './registration.ts';

const readText = (file: string): string => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };

export interface UserProject { id: string; name: string; path: string; kind: ProjectKind }

export class UserHarness {
  private readonly config: Config;
  private readonly run: RunCli;
  private readonly audit: Audit;
  private readonly projects: () => UserProject[];

  constructor(config: Config, run: RunCli, audit: Audit = () => {}, projects: () => UserProject[] = () => []) {
    this.config = config;
    this.run = run;
    this.audit = audit;
    this.projects = projects;
  }

  private note(action: string, outcome: string, where = `${this.config.userMcpName} and ${this.config.userClaudeMd}`) { this.audit({ actor: 'person', area: 'mcp', action, detail: where, outcome }); }

  private cli(): string | null {
    const found = resolveExecutable(this.config.claudePath, 'claude');
    try { return found && fs.lstatSync(found) ? found : null; } catch { return null; }
  }

  private needCli(doing: string): string {
    const cli = this.cli();
    if (!cli) throw new HttpError(`The Claude Code CLI was not found, so ${doing}. Install it (npm install -g @anthropic-ai/claude-code) or set ACC_CLAUDE_PATH, then try again.`, 409);
    return cli;
  }

  status(): UserHarnessStatus {
    const { config } = this;
    const server = serverState(config);
    const block = blockState(readText(config.userClaudeMd), config.userMcpName);
    const projects = this.projects().filter((p) => fs.existsSync(p.path)).map((p) => ({ projectId: p.id, name: p.name, kind: p.kind, on: serverState(config, p.path) === 'present' }));
    const local = projects.some((p) => p.on);
    const state: UserHarnessState = server === 'present' && block === 'present' ? 'on' : (server === 'absent' || server === 'foreign') && block === 'absent' ? 'off' : 'drifted';
    const mode = server === 'present' || server === 'changed' ? 'user' : local ? 'projects' : 'off';
    const missing = mode === 'projects' ? projects.filter((p) => (p.kind === 'general') !== p.on) : [];
    const cli = this.cli();
    const note = block === 'unbalanced' ? `The markers in ${config.userClaudeMd} are not one balanced pair; fix them by hand first.`
      : server === 'foreign' ? `Another MCP server already uses the name ${config.userMcpName}; set ACC_USER_MCP_NAME to a different name.`
      : missing.length ? `${missing.map((p) => p.name).join(', ')} ${missing.length === 1 ? 'is' : 'are'} not set as the per-project choice says (on for non-code projects, off for software). Choosing it again brings them in line.`
      : state === 'drifted' && mode !== 'projects' ? 'Part of it is missing or was edited. Turning it on again repairs it; turning it off removes what is left.'
      : null;
    return { state: mode === 'projects' ? 'on' : state, server: server === 'foreign' ? 'absent' : server, block, serverName: config.userMcpName, claudeMdPath: config.userClaudeMd, cli: { found: cli !== null, path: cli }, note, mode, projects };
  }

  // One change at a time: two requests at once would interleave the CLI's writes to ~/.claude.json.
  private queue: Promise<unknown> = Promise.resolve();
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  enable(): Promise<UserHarnessStatus> { return this.serial(() => this.turnOn()); }
  perProject(): Promise<UserHarnessStatus> { return this.serial(() => this.splitByProject()); }
  disable(): Promise<UserHarnessStatus> { return this.serial(() => this.turnOff()); }

  private async turnOn(): Promise<UserHarnessStatus> {
    const { config } = this;
    const before = this.status();
    if (before.block === 'unbalanced') throw new HttpError(before.note ?? 'The markers in the file are unbalanced.', 409);
    if (serverState(config) === 'foreign') throw new HttpError(before.note ?? 'The MCP server name is taken.', 409);
    const cli = this.needCli('nothing was changed');
    if (before.server !== 'absent') await this.invoke(cli, removeArgs(config));
    await this.invoke(cli, addArgs(config));
    try {
      const file = config.userClaudeMd;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      writeAtomic(file, withBlock(readText(file), config.userMcpName));
    } catch (error) {
      await this.run(cli, removeArgs(config));
      throw new HttpError(`Could not write ${config.userClaudeMd}: ${(error as Error).message}`, 500);
    }
    // Only once the user-level server is in: a failed add must not leave every project without tools.
    await this.removeLocal(cli);
    this.note('user-level tools turned on', 'on');
    return this.status();
  }

  // Off for every session, on only in the folders of non-code projects: a software repository's sessions do not carry
  // ERZA's tool list. The user-level block goes too, since it would tell every session about tools it lacks.
  private async splitByProject(): Promise<UserHarnessStatus> {
    const { config } = this;
    const before = this.status();
    if (before.block === 'unbalanced') throw new HttpError(before.note ?? 'The markers in the file are unbalanced.', 409);
    if (serverState(config) === 'foreign') throw new HttpError(before.note ?? 'The MCP server name is taken.', 409);
    const cli = this.needCli('nothing was changed');
    const turned: string[] = [];
    const failed: string[] = [];
    for (const p of this.projects()) {
      if (!fs.existsSync(p.path)) continue;
      const has = serverState(config, p.path);
      if (has === 'foreign') continue;
      const want = p.kind === 'general';
      if (want && has === 'present') continue;
      try {
        if (has !== 'absent') await this.invoke(cli, removeArgs(config, 'local'), p.path);
        if (want) await this.invoke(cli, addArgs(config, 'local'), p.path);
        if (want || has !== 'absent') turned.push(`${p.name} ${want ? 'on' : 'off'}`);
      } catch (error) { failed.push(`${p.name}: ${(error as Error).message}`); }
    }
    // The user-level server goes only when every project is set, so a failure leaves tools where they were.
    if (failed.length) {
      this.note('tools set per project', 'partly', `${turned.join(', ')}; failed ${failed.join('; ')}`);
      throw new HttpError(`Not every project could be set; the user-level tools were left on. ${failed.join(' ')}`, 502);
    }
    if (before.server !== 'absent') await this.invoke(cli, removeArgs(config));
    if (before.block !== 'absent') writeAtomic(config.userClaudeMd, withoutBlock(readText(config.userClaudeMd)));
    this.note('tools set per project', 'per project', turned.join(', ') || 'no change');
    return this.status();
  }

  private async turnOff(): Promise<UserHarnessStatus> {
    const { config } = this;
    const before = this.status();
    if (before.block === 'unbalanced') throw new HttpError(before.note ?? 'The markers in the file are unbalanced.', 409);
    if (before.server !== 'absent' || before.projects.some((p) => p.on)) {
      const cli = this.needCli('the servers cannot be removed');
      if (before.server !== 'absent') await this.invoke(cli, removeArgs(config));
      await this.removeLocal(cli);
    }
    if (before.block !== 'absent') {
      const file = config.userClaudeMd;
      writeAtomic(file, withoutBlock(readText(file)));
    }
    this.note('user-level tools turned off', 'off');
    return this.status();
  }

  private async removeLocal(cli: string): Promise<void> {
    for (const p of this.projects()) if (fs.existsSync(p.path) && serverState(this.config, p.path) !== 'absent' && serverState(this.config, p.path) !== 'foreign') await this.invoke(cli, removeArgs(this.config, 'local'), p.path);
  }

  private async invoke(cli: string, args: string[], cwd?: string): Promise<void> {
    const r = await this.run(cli, args, cwd);
    if (!r.found) throw new HttpError(`The Claude Code CLI could not be started (${cli}).`, 409);
    if (r.code !== 0) throw new HttpError(`claude ${args.slice(0, 2).join(' ')} failed${cwd ? ` in ${cwd}` : ''}: ${r.out.split(/\r?\n/)[0] || `exit code ${r.code}`}`, 502);
  }
}
