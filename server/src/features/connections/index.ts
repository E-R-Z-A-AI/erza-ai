import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import type { Store } from '../../shared/store.ts';
import type { SecretVault } from '../access/index.ts';
import { ServiceCalls, type CallDeps } from './calls.ts';
import { ServiceCatalog } from './catalog.ts';
import { ConnectionManager } from './manager.ts';
import { ConnectionPlacements } from './placement.ts';
import { OAuthFlow } from './oauth.ts';
import { egressFetch } from '../../shared/net-guard/index.ts';
import { Poller } from './poller.ts';
import { ConnectionStore } from './store.ts';
import type { Deliver } from './webhook.ts';

export { connectionsAccess } from './access.ts';
export { connectionRoutes } from './routes.ts';
export { deliveryVerifier, serviceHookRoutes, type Delivery, type Deliver, type DeliveryVerdict } from './webhook.ts';
export { ConnectionProblem, ServiceCalls, Scrub, type PreparedCall, type CallResult } from './calls.ts';
export { ServiceCatalog } from './catalog.ts';
export { hostsOf, type ConnectionView, type ServiceView } from './manager.ts';
export { fromOpenApi, SpecError } from './openapi.ts';
export { riskOf, actionScopes as scopesOf, RISK_TEXT, type Risk, type ServiceAction, type ServiceDefinition, type ServiceTrigger } from './definition.ts';
export { CALLBACK_PATH } from './oauth.ts';
export { ConnectionPlacements } from './placement.ts';
export { servicePresets } from './presets.ts';

export interface Connections {
  placements: ConnectionPlacements; catalog: ServiceCatalog; store: ConnectionStore; oauth: OAuthFlow; calls: ServiceCalls; manager: ConnectionManager; poller: Poller;
  link(hooks: { deliver: Deliver; listening: (connectionId: string, trigger: string) => Promise<boolean> }): void;
}

export function createConnections(d: { config: Config; store: Store; secrets: SecretVault; fetchFn?: typeof fetch; warn?: (line: string) => void; files?: CallDeps['files']; audit?: Audit }): Connections {
  const { config } = d;
  const fetchFn = d.fetchFn ?? egressFetch(config);
  const store = new ConnectionStore(d.store, d.secrets);
  const catalog = new ServiceCatalog(config.connectionServicesDir);
  const oauth = new OAuthFlow({ config, store, catalog, fetchFn });
  const calls = new ServiceCalls({ config, catalog, store, oauth, fetchFn, ...(d.files ? { files: d.files } : {}), ...(d.audit ? { audit: d.audit } : {}) });
  const manager = new ConnectionManager({ config, store, catalog, oauth });
  const hooks = { deliver: (async () => 0) as Deliver, listening: (async () => false) as (connectionId: string, trigger: string) => Promise<boolean> };
  const poller = new Poller({ config, catalog, store, calls, deliver: (x) => hooks.deliver(x), listening: (c, t) => hooks.listening(c, t), warn: d.warn ?? ((l) => console.warn(l)) });
  return { placements: new ConnectionPlacements(d.store), catalog, store, oauth, calls, manager, poller, link: (h) => { hooks.deliver = h.deliver; hooks.listening = h.listening; } };
}
