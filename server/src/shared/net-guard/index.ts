export { classifyAddress, type AddressClass } from './classify.ts';
export { hostEntry, ListableRefusal, NetGuard, type NetGuardOptions, type Pinned } from './guard.ts';
export { guardedFetch } from './pinned-fetch.ts';
export { startForwardProxy, type ForwardProxy, type ForwardProxyOptions } from './forward-proxy.ts';
export { networkEntry, LINK_LOCAL_RANGES, type NetworkEntry } from './entry.ts';
export { deniedAddress, egressRefusal, hasEgressLists, normalHost, ruleMatches, type EgressLists } from './egress-rules.ts';
export { startPolicyProxy, type PolicyProxy, type PolicyProxyOptions } from './policy-proxy.ts';

import { NetGuard } from './guard.ts';
import { guardedFetch } from './pinned-fetch.ts';
import type { CoreConfig } from '../config/core.ts';
import type { EgressConfig } from '../config/egress.ts';

type Reach = Pick<EgressConfig, 'egressPrivateHosts' | 'egressDnsTimeoutMs'> & Pick<CoreConfig, 'port' | 'runnerAdminPort'>;
export const egressFetch = (c: Reach, privateHosts: readonly string[] = c.egressPrivateHosts): typeof fetch => guardedFetch(new NetGuard({ privateHosts: [...privateHosts], dnsTimeoutMs: c.egressDnsTimeoutMs, refusedPorts: [c.port, c.runnerAdminPort] }));
