import { isIP } from 'node:net';
import { classifyAddress, NetGuard } from '../../../shared/net-guard/index.ts';

export interface HostRule { pattern: string; privateOk: boolean }
export interface Resolved { host: string; address: string; private: boolean }

export class HostRefused extends Error {}

export interface HostGuard {
  // The declared rule for a host name, or a refusal; no lookup.
  rule(host: string): HostRule;
  // The name rule, then one lookup whose every address must pass; the caller connects to the address returned.
  check(target: { host: string; port: number }): Promise<Resolved>;
  // Refuses with one audit row; for refusals decided outside the guard, such as plain text to a public address.
  refuse(host: string, why: string): never;
}

const bare = (h: string) => (h.startsWith('[') ? h.slice(1, -1) : h).toLowerCase().replace(/\.$/, '');

// "*.x.com" matches one or more labels below x.com, never x.com itself or evilx.com.
export const hostMatches = (pattern: string, host: string): boolean => {
  const p = bare(pattern);
  const h = bare(host);
  return p.startsWith('*.') ? h.endsWith(p.slice(1)) && h.length > p.length - 1 : h === p;
};

export function createHostGuard(a: { rules: HostRule[]; resolve?: (host: string) => Promise<string[]>; dnsTimeoutMs: number; ownerPrivate: string[]; audit: (host: string, why: string) => void }): HostGuard {
  const refuse = (host: string, why: string): never => { a.audit(host, why); throw new HostRefused(`${host} is not reachable for this service: ${why}.`); };
  const rule = (raw: string): HostRule => {
    const host = bare(raw);
    if (!host || /[@/\s\\]/.test(host)) return refuse(host || '(empty)', 'not a host name');
    const r = a.rules.find((x) => hostMatches(x.pattern, host));
    if (!r) return refuse(host, 'not declared by the service');
    if (isIP(host) && !r.privateOk) return refuse(host, 'an address literal is not allowed');
    return r;
  };
  return {
    rule,
    refuse,
    async check(target) {
      const r = rule(target.host);
      const host = bare(target.host);
      if (!Number.isInteger(target.port) || target.port < 1 || target.port > 65_535) return refuse(host, 'not a valid port');
      const guard = new NetGuard({ privateHosts: r.privateOk ? [host, ...a.ownerPrivate] : a.ownerPrivate, dnsTimeoutMs: a.dnsTimeoutMs, ...(a.resolve ? { resolve: a.resolve } : {}) });
      try {
        const pinned = await guard.pin(new URL(`https://${isIP(host) === 6 ? `[${host}]` : host}`));
        return { host, address: pinned.address, private: classifyAddress(pinned.address) === 'private' };
      } catch (e) { return refuse(host, e instanceof Error ? e.message.replace(/\.$/, '') : 'the address could not be checked'); }
    },
  };
}
