import { PERSONAL_ENV, PROJECT_ID_ENV, type Config } from '../../shared/config.ts';
import type { McpSpec } from '../mcp/index.ts';

// The runtime may start it with a bare environment, so it is told where the bridge and its token file are.
// personal: whether a project id is the personal space, which alone is offered the tools spanning projects.
export const erzaToolsSpec = (config: Config, personal: (projectId: string) => boolean = () => false) => (projectId: string | null): McpSpec => ({
  name: 'erza-tools', transport: 'stdio', command: config.nodePath, args: [config.erzaToolsServer],
  env: { ACC_HOST: config.host, ACC_PORT: String(config.port), ACC_DATA_DIR: config.dataDir, ACC_BROWSER_ENABLED: config.browserEnabled ? '1' : '0', ...(projectId ? { [PROJECT_ID_ENV]: projectId } : {}), ...(projectId && personal(projectId) ? { [PERSONAL_ENV]: '1' } : {}) },
  ...(config.erzaToolsAlwaysLoad ? { alwaysLoad: true } : {}),
});
