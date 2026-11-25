import type { McpConnection, McpConnectionsResponse, ProjectListItem, ProjectsResponse, SkillSummary, SkillsResponse } from '../contracts/api.ts';
import { CliError, enc, type Api } from './api.ts';

function pick<T>(items: T[], what: string, ref: string, label: (t: T) => string): T {
  if (items.length === 1) return items[0];
  throw new CliError(items.length === 0 ? `No ${what} matches '${ref}'.` : `'${ref}' matches several ${what}s: ${items.map(label).join(', ')}. Use the id.`);
}

export async function resolveProject(api: Api, ref: string | undefined): Promise<ProjectListItem> {
  if (!ref) throw new CliError('Name the project with --project <id or name>.');
  const { projects } = await api.get<ProjectsResponse>('/api/projects');
  const byId = projects.find((p) => p.id === ref);
  if (byId) return byId;
  const lower = ref.toLowerCase();
  return pick(projects.filter((p) => p.name.toLowerCase() === lower), 'project', ref, (p) => `${p.name} (${p.id})`);
}

export async function resolveSkill(api: Api, ref: string): Promise<SkillSummary> {
  const { skills } = await api.get<SkillsResponse>(`/api/skills?q=${enc(ref)}`);
  const byId = skills.filter((s) => s.id === ref);
  return pick(byId.length ? byId : skills.filter((s) => s.name === ref), 'skill', ref, (s) => `${s.name} (${s.id})`);
}

export async function resolveConnection(api: Api, ref: string): Promise<McpConnection> {
  const { connections } = await api.get<McpConnectionsResponse>('/api/mcp/connections');
  const byId = connections.find((c) => c.id === ref);
  return byId ?? pick(connections.filter((c) => c.name === ref), 'connection', ref, (c) => `${c.name} (${c.id})`);
}
