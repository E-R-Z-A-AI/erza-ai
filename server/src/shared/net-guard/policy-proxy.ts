import { lookup } from 'node:dns/promises';
import { deniedAddress, egressRefusal, type EgressLists } from './egress-rules.ts';
import { startForwardProxy, type ForwardProxy } from './forward-proxy.ts';
import { NetGuard, type NetGuardOptions } from './guard.ts';

export interface PolicyProxyOptions {
  lists: EgressLists;
  // The runtime's own needs (its model API, the configured baseline), allowed beside the list.
  extra: string[];
  // Private hosts this proxy may reach, such as a model endpoint on this computer; everything else private is refused.
  privateHosts: string[];
  dnsTimeoutMs: number;
  refusedPorts: number[];
  onRefused: (host: string, why: string) => void;
  resolve?: NetGuardOptions['resolve'];
}

export interface PolicyProxy extends ForwardProxy { url: string; port: number }

// A forward proxy that lets through only what the policy allows, on top of the address checks every proxy makes.
export async function startPolicyProxy(o: PolicyProxyOptions): Promise<PolicyProxy> {
  const system = async (host: string) => (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);
  const resolve = async (host: string) => {
    const addresses = await (o.resolve ?? system)(host);
    const denied = deniedAddress(addresses, o.lists);
    if (denied) throw new Error(denied);
    return addresses;
  };
  const guard = new NetGuard({ privateHosts: o.privateHosts, dnsTimeoutMs: o.dnsTimeoutMs, refusedPorts: o.refusedPorts, resolve });
  const proxy = await startForwardProxy({ guard, refuse: (url) => egressRefusal(url.hostname, o.lists, o.extra), onRefused: (host, why) => o.onRefused(host, why) });
  const where = new URL(proxy.server);
  where.username = proxy.username;
  where.password = proxy.password;
  return { ...proxy, url: where.toString().replace(/\/$/, ''), port: Number(where.port) };
}
