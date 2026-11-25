import type { DatabaseProviders } from '../../shared/infrastructure/database/index.ts';
import type { KeyVault } from '../../shared/vault.ts';
import { BrowserLog } from './action-log.ts';
import { BrowserActions } from './actions.ts';
import { BrowserProfiles } from './profiles.ts';
import { browserRoutes } from './routes.ts';
import { SavedRows } from './saved-rows.ts';
import { savedRoutes } from './saved-routes.ts';
import { BROWSER_ASK_TOOL, BrowserSessions, type BrowserDeps, type BrowserOwner } from './sessions.ts';
import { BrowserSignIns } from './signins.ts';
import { BrowserSites } from './site-rules.ts';
import { BrowserStepRuns, type PageRequest, type PageResult } from './step-runs.ts';
import { browserToolRoutes } from './tool-routes.ts';
import { VaultActions } from './vault-actions.ts';

export { browserAccess } from './access.ts';
export { BROWSER_MIGRATIONS } from './action-log.ts';
export { BROWSER_SAVED_MIGRATIONS } from './saved-rows.ts';
export type { BrowserFiles } from './downloads.ts';
export { BROWSER_ASK_TOOL };
export type { BrowserOwner, PageRequest, PageResult };

// vaults: one for the keys that seal saved profiles, one for saved sign-ins; each its own file.
export interface BrowserFeatureDeps extends Omit<BrowserDeps, 'log' | 'profiles' | 'sites'> {
  databases: DatabaseProviders;
  projectExists: (id: string) => boolean;
  vaults: { profiles: KeyVault; signIns: KeyVault };
}

export interface BrowserFeature {
  sessions: BrowserSessions;
  readPage: (req: PageRequest, signal: AbortSignal) => Promise<PageResult>;
  routes: () => ReturnType<typeof browserRoutes>;
  toolRoutes: () => ReturnType<typeof browserToolRoutes>;
  savedRoutes: () => ReturnType<typeof savedRoutes>;
}

export function createBrowser(d: BrowserFeatureDeps): BrowserFeature {
  const log = new BrowserLog(d.databases);
  const rows = new SavedRows(d.databases);
  const profiles = new BrowserProfiles({ config: d.config, rows, vault: d.vaults.profiles, audit: d.audit });
  const signIns = new BrowserSignIns({ config: d.config, rows, vault: d.vaults.signIns, audit: d.audit });
  const open: { sessions: BrowserSessions | null } = { sessions: null };
  // An open browser follows a changed rule at once: a site set to never is refused on its next connection.
  const sites = new BrowserSites({ config: d.config, rows, audit: d.audit, changed: (projectId, rules) => { for (const b of open.sessions?.list(projectId) ?? []) b.sites = rules; } });
  const sessions = new BrowserSessions({ ...d, log, profiles, sites: (projectId) => sites.rules(projectId) });
  open.sessions = sessions;
  const vault = new VaultActions({ config: d.config, sessions, log, audit: d.audit, signIns, files: d.files ?? (() => null) });
  const actions = new BrowserActions({ config: d.config, sessions, log, audit: d.audit, vault });
  const steps = new BrowserStepRuns({ config: d.config, sessions, actions, profiles });
  return {
    sessions,
    readPage: (req, signal) => steps.run(req, signal),
    routes: () => browserRoutes({ config: d.config, sessions, log, audit: d.audit, projectExists: d.projectExists }),
    toolRoutes: () => browserToolRoutes({ config: d.config, sessions, actions, profiles }),
    savedRoutes: () => savedRoutes({ config: d.config, profiles, signIns, sites, projectExists: d.projectExists }),
  };
}
