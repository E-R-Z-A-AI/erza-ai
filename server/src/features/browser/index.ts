import type { DatabaseProviders } from '../../shared/infrastructure/database/index.ts';
import { BrowserLog } from './action-log.ts';
import { BrowserActions, type PageRequest, type PageResult } from './actions.ts';
import { browserRoutes } from './routes.ts';
import { BROWSER_ASK_TOOL, BrowserSessions, type BrowserDeps, type BrowserOwner } from './sessions.ts';
import { browserToolRoutes } from './tool-routes.ts';

export { browserAccess } from './access.ts';
export { BROWSER_MIGRATIONS } from './action-log.ts';
export { BROWSER_ASK_TOOL };
export type { BrowserOwner, PageRequest, PageResult };

export interface BrowserFeatureDeps extends Omit<BrowserDeps, 'log'> { databases: DatabaseProviders; projectExists: (id: string) => boolean }

export interface BrowserFeature {
  sessions: BrowserSessions;
  readPage: (req: PageRequest, signal: AbortSignal) => Promise<PageResult>;
  routes: () => ReturnType<typeof browserRoutes>;
  toolRoutes: () => ReturnType<typeof browserToolRoutes>;
}

export function createBrowser(d: BrowserFeatureDeps): BrowserFeature {
  const log = new BrowserLog(d.databases);
  const sessions = new BrowserSessions({ ...d, log });
  const actions = new BrowserActions({ config: d.config, sessions, log, audit: d.audit });
  return {
    sessions,
    readPage: (req, signal) => actions.readPage(req, signal),
    routes: () => browserRoutes({ config: d.config, sessions, log, audit: d.audit, projectExists: d.projectExists }),
    toolRoutes: () => browserToolRoutes({ config: d.config, sessions, actions }),
  };
}

