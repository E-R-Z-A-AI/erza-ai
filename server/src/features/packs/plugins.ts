import fs from 'node:fs';
import path from 'node:path';
import type { PluginContents, PluginsResponse } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { isWithin } from '../../shared/paths.ts';

type Json = Record<string, unknown>;

const readJson = (file: string): Json | null => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) as Json : null);
const list = (dir: string): fs.Dirent[] => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const asList = (v: unknown): string[] => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

// Hook and MCP declarations may sit inline in plugin.json or in files it names; both are read, nothing is run.
function contents(key: string, root: string): PluginContents {
  const problems: string[] = [];
  const safely = <T>(what: string, read: () => T, fallback: T): T => { try { return read(); } catch (e) { problems.push(`${what}: ${(e as Error).message}`); return fallback; } };
  const manifest = safely('plugin.json', () => readJson(path.join(root, '.claude-plugin', 'plugin.json')), null) ?? {};
  const inside = (rel: string) => { const full = path.resolve(root, rel); return isWithin(path.resolve(root), full) ? full : null; };
  const declared = (field: string, fallback: string): Json[] => {
    const value = manifest[field];
    const inline = value && typeof value === 'object' && !Array.isArray(value) ? [value as Json] : [];
    const files = [...new Set([fallback, ...asList(value)].map(inside).filter((f): f is string => f !== null))];
    return [...inline, ...files.map((file) => safely(path.relative(root, file), () => readJson(file), null)).filter((j): j is Json => j !== null)];
  };
  const mcpServers = declared('mcpServers', '.mcp.json').flatMap((j) => Object.keys((j.mcpServers ?? j) as Json));
  const hooks = declared('hooks', 'hooks/hooks.json').flatMap((j) => Object.keys((j.hooks ?? j) as Json)).filter((k) => k !== 'description');
  const commandDirs = [path.join(root, 'commands'), ...asList(manifest.commands).map(inside).filter((d): d is string => d !== null)];
  const commands = commandDirs.flatMap((d) => list(d).filter((e) => e.isFile() && e.name.endsWith('.md')).map((e) => `/${e.name.slice(0, -3)}`));
  const skills = list(path.join(root, 'skills')).filter((e) => e.isDirectory() && fs.existsSync(path.join(root, 'skills', e.name, 'SKILL.md'))).length;
  return {
    key, name: typeof manifest.name === 'string' ? manifest.name : key.split('@')[0], version: typeof manifest.version === 'string' ? manifest.version : null,
    path: root, skills, mcpServers: [...new Set(mcpServers)].sort(), hooks: [...new Set(hooks)].sort(), commands: [...new Set(commands)].sort(), problems,
  };
}

// The same plugins, and the same newest-install rule, as the skills library reads.
export function pluginContents(config: Config): PluginsResponse {
  if (!fs.existsSync(config.pluginManifest)) return { plugins: [], errors: [] };
  let manifest: { plugins?: Record<string, { installPath?: unknown; lastUpdated?: unknown }[]> };
  try { manifest = JSON.parse(fs.readFileSync(config.pluginManifest, 'utf8')); } catch (e) { return { plugins: [], errors: [`Installed plugins could not be read: ${(e as Error).message}`] }; }
  const plugins: PluginContents[] = [];
  for (const [key, installs] of Object.entries(manifest.plugins ?? {})) {
    const listed = (Array.isArray(installs) ? installs : []).filter((i) => typeof i?.installPath === 'string');
    const newest = listed.reduce((best, i) => (String(i.lastUpdated ?? '') >= String(best.lastUpdated ?? '') ? i : best), listed[0]);
    if (newest) plugins.push(contents(key, newest.installPath as string));
  }
  return { plugins: plugins.sort((a, b) => a.name.localeCompare(b.name)), errors: [] };
}
