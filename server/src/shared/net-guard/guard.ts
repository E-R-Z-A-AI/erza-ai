import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { classifyAddress, isLoopback } from './classify.ts';

export interface NetGuardOptions {
  privateHosts: string[];
  dnsTimeoutMs: number;
  // ERZA's own listeners: never reached on this computer or a private address, whoever lists the host.
  refusedPorts?: number[];
  // This computer's own addresses: ERZA's ports are refused there too, public or not (ACC_HOST=0.0.0.0 listens on all of them).
  ownAddresses?: string[];
  // Loopback only on a port a private host entry names: a bare localhost entry does not open every local service.
  loopbackNeedsPort?: boolean;
  resolve?: (host: string) => Promise<string[]>;
}

export interface Pinned { host: string; address: string }

// A refusal the owner can lift by listing the host under the project's private hosts.
export class ListableRefusal extends Error {}

const system = async (host: string) => (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);

const bare = (host: string) => (host.startsWith('[') ? host.slice(1, -1) : host).toLowerCase();

// A private host entry: a name or address, with :port ([v6]:port for IPv6) to open only that port.
export function hostEntry(text: string): { host: string; port?: number } {
  const e = text.trim().toLowerCase();
  const m = /^\[([^\]]+)\](?::(\d+))?$/.exec(e) ?? /^([^:]+):(\d+)$/.exec(e);
  return m ? { host: m[1]!, ...(m[2] ? { port: Number(m[2]) } : {}) } : { host: e };
}

export class NetGuard {
  private readonly privateHosts: { host: string; port?: number }[];
  private readonly resolver: (host: string) => Promise<string[]>;
  private readonly timeoutMs: number;
  private readonly refusedPorts: number[];
  private readonly ownAddresses: Set<string>;
  private readonly loopbackNeedsPort: boolean;

  constructor(o: NetGuardOptions) {
    this.privateHosts = o.privateHosts.map(hostEntry);
    this.resolver = o.resolve ?? system;
    this.timeoutMs = o.dnsTimeoutMs;
    this.refusedPorts = o.refusedPorts ?? [];
    this.ownAddresses = new Set((o.ownAddresses ?? []).map((a) => bare(a).split('%')[0]!));
    this.loopbackNeedsPort = o.loopbackNeedsPort ?? false;
  }

  // Resolves once; every address must pass, and the caller connects to the one returned.
  async pin(url: URL): Promise<Pinned> {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(`${url.protocol.replace(':', '')} addresses are not allowed; use http or https.`);
    if (url.username || url.password) throw new Error('An address with a user name or password in it is not allowed.');
    const host = bare(url.hostname);
    const addresses = isIP(host) ? [host] : await this.lookup(host);
    if (addresses.length === 0) throw new Error(`${host} did not resolve to an address.`);
    const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
    const optedIn = this.privateHosts.some((e) => e.host === host && (e.port === undefined || e.port === port));
    for (const a of addresses) {
      const kind = classifyAddress(a);
      if (kind === 'forbidden') throw new Error(`${host} resolves to ${a}, an address a call never reaches (metadata, link-local, unspecified or multicast).`);
      if ((kind === 'private' || this.ownAddresses.has(bare(a))) && this.refusedPorts.includes(port)) throw new Error(`${host}:${port} is ERZA's own port on a private address, which a call never reaches.`);
      if (this.loopbackNeedsPort && isLoopback(a) && !this.privateHosts.some((e) => e.host === host && e.port === port)) throw new ListableRefusal(`${host} is this computer; the browser reaches it only on a port the project lists, such as ${host}:${port}.`);
      if (kind === 'private' && !optedIn) throw new ListableRefusal(`${host} resolves to ${a}, a private address; list ${host} under the project's private hosts (or ACC_EGRESS_PRIVATE_HOSTS outside workflows) to allow it.`);
    }
    return { host, address: addresses[0]! };
  }

  private async lookup(host: string): Promise<string[]> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timed out')), this.timeoutMs); });
    try {
      return await Promise.race([this.resolver(host), late]);
    } catch (e) {
      throw new Error(`Could not resolve ${host} safely: ${e instanceof Error ? e.message : String(e)}.`);
    } finally { clearTimeout(timer); }
  }
}
