import type { HealthResponse, VersionStatus } from '../../contracts/api.ts';
import type { Command } from '../context.ts';
import { versionLines } from './update.ts';

export const status: Command = async ({ api, emit }) => {
  const health = await api.get<HealthResponse>('/api/health');
  const version = await api.get<VersionStatus>('/api/lifecycle/version?fresh=1').catch(() => null);
  const lines = [
    `ERZA is running at http://${api.config.host}:${api.config.port}`,
    ...(version ? versionLines(version) : []),
    ...health.tools.map((t) => `  ${t.label}: ${t.found ? t.version ?? 'found' : 'not found'}`),
    ...health.providers.map((p) => `  provider ${p.id}: modes ${p.modes.map((m) => m.value).join(', ')} (default ${p.defaultMode})`),
    `  sessions at once: ${health.limits.maxRunningSessions}`,
  ];
  emit(health, lines.join('\n'));
  return 0;
};
