import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { RunEntry, RunKind } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { redactSecrets } from '../../shared/redact.ts';
import { fromClaudeShape } from '../mcp/index.ts';
import { disclose, limitsOf, PROJECT_SKILL_DIRS } from '../skills/index.ts';
import { readConfig, readJsonConfig } from './files.ts';
import { hookEntries, type RawEntry, settingEntries } from './hooks.ts';
import { KitMatch } from './known.ts';

const INSTRUCTION_FILES = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md'];
const CLAUDE_SETTINGS = ['.claude/settings.json', '.claude/settings.local.json'];

interface Found extends RawEntry { runtime: RunEntry['runtime']; where: string; known: boolean }
export interface RunScan { entries: RunEntry[]; pending: RunEntry[]; fingerprint: string; truncated: boolean }

const AGENT_CONFIG = [...CLAUDE_SETTINGS, '.codex/hooks.json', '.codex/config.toml', '.mcp.json', ...INSTRUCTION_FILES, ...PROJECT_SKILL_DIRS];

// A project path a runtime loads on its own (instructions, MCP servers, hooks, settings, skills); posix, relative to the root.
export function isAgentConfigPath(relative: string): boolean {
  const r = relative.toLowerCase();
  return [...AGENT_CONFIG, '.claude', '.codex'].some((p) => r === p.toLowerCase() || r.startsWith(`${p.toLowerCase()}/`));
}

// What the scan reads at a known path, cheaply: when none of these moved the scan would find the same things.
export function scanSignature(root: string): string {
  return AGENT_CONFIG
    .map((rel) => { const s = fs.statSync(path.join(root, rel), { throwIfNoEntry: false }); return s ? `${s.mtimeMs}:${s.size}` : '-'; })
    .join('|');
}

export const runsCode = (kind: RunKind): boolean => kind !== 'instructions';

// Reads the folder as data: nothing in it is executed, imported or followed outside it.
export function scanProject(config: Config, root: string): RunScan {
  const kit = new KitMatch(config.kitDir, config.fileLimitChars);
  const found: Found[] = [];
  const unreadable = (runtime: Found['runtime'], where: string, why: string): void => { found.push({ kind: 'unreadable', runtime, where, detail: why, runs: 'could not be read, so what it starts is unknown', known: false }); };

  for (const rel of CLAUDE_SETTINGS) hooksFrom('claude', rel, rel === CLAUDE_SETTINGS[0] && kit.wiringIdentical(root, 'claude'));
  hooksFrom('codex', '.codex/hooks.json', kit.wiringIdentical(root, 'codex'));

  function hooksFrom(runtime: 'claude' | 'codex', rel: string, known: boolean): void {
    const read = readJsonConfig(root, rel, config.fileLimitChars);
    if (!read.found) return;
    if ('unreadable' in read) return unreadable(runtime, rel, read.unreadable);
    const hooks = hookEntries(read.json);
    if (typeof hooks === 'string') return unreadable(runtime, rel, hooks);
    for (const h of [...hooks, ...(runtime === 'claude' ? settingEntries(read.json) : [])]) found.push({ ...h, runtime, where: rel, known });
  }

  const mcp = readJsonConfig(root, '.mcp.json', config.fileLimitChars);
  if (mcp.found && 'unreadable' in mcp) unreadable('claude', '.mcp.json', mcp.unreadable);
  else if (mcp.found) {
    const servers = mcp.json.mcpServers;
    for (const [name, raw] of Object.entries(servers && typeof servers === 'object' && !Array.isArray(servers) ? servers : {})) {
      const spec = fromClaudeShape(name, raw);
      if (!spec) { unreadable('claude', '.mcp.json', `server ${name} is not a command or an address`); continue; }
      const sets = spec.transport === 'stdio' ? Object.keys(spec.env ?? {}) : [];
      const runs = spec.transport === 'stdio' ? `${[spec.command, ...spec.args].join(' ')}${sets.length ? ` (sets ${sets.join(', ')})` : ''}` : spec.url;
      // ERZA passes its own servers to the runtime itself and writes none here, so no entry of this file is its own.
      found.push({ kind: 'mcp', runtime: 'claude', where: '.mcp.json', detail: name, runs, known: false });
    }
  }

  if (readConfig(root, '.codex/config.toml', config.fileLimitChars).found) unreadable('codex', '.codex/config.toml', 'ERZA does not read TOML');

  for (const base of PROJECT_SKILL_DIRS) {
    let dirs: fs.Dirent[] = [];
    try { dirs = fs.readdirSync(path.join(root, base), { withFileTypes: true }).filter((e) => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name)); } catch { continue; }
    for (const d of dirs) {
      const { scripts } = disclose(path.join(root, base, d.name), limitsOf(config));
      if (!scripts.length) continue;
      const rels = scripts.map((s) => `${base}/${d.name}/${s.path}`);
      found.push({ kind: 'skill', runtime: 'any', where: `${base}/${d.name}`, detail: d.name, runs: scripts.map((s) => `${s.path} (${s.interpreter})`).join(', '), known: rels.every((r) => kit.identical(root, r)) });
    }
  }

  for (const file of INSTRUCTION_FILES) {
    const stat = fs.lstatSync(path.join(root, file), { throwIfNoEntry: false });
    if (stat) found.push({ kind: 'instructions', runtime: 'any', where: file, detail: 'read by the agent at the start', runs: `${stat.size} bytes`, known: kit.identical(root, file) });
  }

  const hash = createHash('sha256');
  for (const f of found.filter((e) => runsCode(e.kind))) hash.update(JSON.stringify([f.kind, f.runtime, f.where, f.detail, f.runs])).update('\n');
  const shown = (f: Found): RunEntry => ({ kind: f.kind, runtime: f.runtime, where: f.where, detail: f.detail, runs: redactSecrets(f.runs).text.slice(0, config.projectRunsTextChars), known: f.known });
  const all = found.map(shown);
  return {
    entries: all.slice(0, config.projectRunsEntries),
    pending: all.filter((e) => runsCode(e.kind) && !e.known),
    fingerprint: hash.digest('hex').slice(0, 16),
    truncated: all.length > config.projectRunsEntries,
  };
}
