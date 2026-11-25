import { randomUUID } from 'node:crypto';
import type { ProviderDescriptor, TeamSettings } from '../../../../contracts/api.ts';
import { TEAM_LEAD_ENV, TEAM_TOOLS_ENV, type Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import type { ProjectRecord } from '../projects/index.ts';
import type { McpLaunch, SessionChoice, SessionExtras } from '../sessions/index.ts';
import { teamPreamble, type TeamProfile } from './settings.ts';

type Extras = (project: ProjectRecord, provider: ProviderDescriptor | null, choice?: SessionChoice) => Promise<SessionExtras>;

export interface TeamExtrasDeps { config: Config; profiles: () => TeamProfile[]; toolsSpec: (projectId: string) => McpLaunch }

// The built-in server, told the lead's id, so it offers the delegation tools to this session alone.
function leadTools(mcp: McpLaunch[], builtin: McpLaunch, leadId: string, tools: string): McpLaunch[] {
  const same = (m: McpLaunch) => m.transport === 'stdio' && builtin.transport === 'stdio' && m.command === builtin.command && m.args.join('\0') === builtin.args.join('\0');
  const found = mcp.find(same) ?? builtin;
  if (found.transport !== 'stdio') return mcp;
  return [...mcp.filter((m) => !same(m)), { ...found, env: { ...found.env, [TEAM_LEAD_ENV]: leadId, [TEAM_TOOLS_ENV]: tools } }];
}

// Only a workflow step builds a team; a lead stored earlier is continued with its own settings.
export const TEAM_REFUSAL = 'A session cannot be started as a team lead here. Teams are built in Workflows: a step that hands out work or asks other personas.';

// A chat-era team delegates by profile; a workflow team delegates to its workers and asks its advisors.
const teamTools = (team: TeamSettings): string => (team.members ? [...(team.members.some((m) => m.role === 'worker') ? ['delegate'] : []), ...(team.members.some((m) => m.role === 'advisor') ? ['ask'] : [])] : ['delegate']).join(',');

// A lead session: the person's limits checked, team mode explained before the request, the delegation tools added.
// leadId: a lead being continued, which keeps its settings and its tools.
export function withTeam(deps: TeamExtrasDeps, extras: Extras): Extras {
  return async (project, provider, choice = {}) => {
    if (choice.team === undefined) return extras(project, provider, choice);
    if (choice.unattended) throw new HttpError('A team run needs the person there for its approvals, so it cannot run unattended.', 409);
    if (!provider?.capabilities.mcp) throw new HttpError(`${provider?.name ?? 'This runtime'} does not take ERZA's tools over MCP, so it cannot lead a team. Choose another lead.`, 409);
    const profiles = deps.profiles();
    if (!choice.leadId && !choice.teamBuilt) throw new HttpError(TEAM_REFUSAL, 403);
    const team = choice.team as TeamSettings;
    const given = await extras(project, provider, choice);
    const id = choice.leadId ?? given.id ?? randomUUID();
    return { ...given, id, team, preamble: [given.preamble, teamPreamble(team, profiles)].filter(Boolean).join('\n\n'), mcp: leadTools(given.mcp ?? [], deps.toolsSpec(project.id), id, teamTools(team)) };
  };
}
