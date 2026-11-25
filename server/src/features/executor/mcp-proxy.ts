import { MCP_UPSTREAM_ENV, PROJECT_ID_ENV, SESSION_ID_ENV, type Config } from '../../shared/config.ts';
import { isLocal } from '../../shared/place.ts';
import type { McpSpec } from '../mcp/index.ts';

// ERZA's own servers are not fronted; the executor's carries the list of native tools it hides, which must reach Claude.
const isBuiltin = (config: Config, s: McpSpec) => s.transport === 'stdio' && s.command === config.nodePath && (s.args[0] === config.erzaToolsServer || s.args[0] === config.executorToolsServer);

// The upstream spec rides in the proxy's environment; the runtime adapter keeps the whole server list off the claude command line. Rules and flags stay on the outer spec.
function front(config: Config, s: McpSpec, session: { id: string; projectId: string }): McpSpec {
  const upstream = s.transport === 'stdio'
    ? { name: s.name, transport: s.transport, command: s.command, args: s.args, env: s.env }
    : { name: s.name, transport: s.transport, url: s.url, headers: s.headers, ...(s.viaBridge ? { viaBridge: s.viaBridge } : {}) };
  return {
    name: s.name, transport: 'stdio', command: config.nodePath, args: [config.mcpProxyServer],
    env: { ACC_HOST: config.host, ACC_PORT: String(config.port), ACC_DATA_DIR: config.dataDir, [PROJECT_ID_ENV]: session.projectId, [SESSION_ID_ENV]: session.id, [MCP_UPSTREAM_ENV]: JSON.stringify(upstream) },
    upstream: s.upstream ?? (s.transport === 'stdio' || isLocal(s.url) ? 'local' : 'remote'),
    ...(s.toolRules ? { toolRules: s.toolRules } : {}),
    ...(s.alwaysLoad ? { alwaysLoad: true } : {}),
    ...('hides' in s && Array.isArray(s.hides) ? { hides: s.hides } : {}),
  };
}

export const proxySpecs = (config: Config, servers: McpSpec[], session: { id: string; projectId: string }): McpSpec[] =>
  servers.map((s) => (isBuiltin(config, s) ? s : front(config, s, session)));

export { mcpProxyRoutes } from './mcp-proxy-routes.ts';
