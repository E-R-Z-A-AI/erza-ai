import type { AccessTable } from '../access/index.ts';

export const runtimesAccess: AccessTable = {
  'GET /api/health': { action: 'runtimes.read' },
  'GET /api/debug/perf': { action: 'runtimes.read' },
};
