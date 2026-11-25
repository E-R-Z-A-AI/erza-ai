import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { classifyAddress } from './address-class.ts';
import { logLine } from './chat/log.ts';

const bare = (host: string): string => (host.startsWith('[') ? host.slice(1, -1) : host).toLowerCase();
const system = async (host: string): Promise<string[]> => (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);

export function egressFetch(hosts: string[], resolve: (host: string) => Promise<string[]> = system): typeof fetch {
  const listed = new Set(hosts.map((h) => bare(h.trim())));
  const check = async (url: URL): Promise<void> => {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(`${url.protocol.replace(':', '')} addresses are not allowed; use http or https.`);
    const host = bare(url.hostname);
    if (!listed.has(host)) throw new Error(`${host} is not on this bundle's egress list (env.schema.json), so the runner will not call it.`);
    const literal = isIP(host) !== 0 || host === 'localhost';
    let allPrivate = true;
    for (const address of isIP(host) ? [host] : await resolve(host)) {
      const kind = classifyAddress(address);
      if (kind === 'forbidden' || (kind === 'private' && !literal)) throw new Error(`${host} resolves to ${address}, an address the runner never calls.`);
      if (kind !== 'private') allPrivate = false;
    }
    if (url.protocol === 'http:' && !(literal && allPrivate)) throw new Error(`${host} is called over plain http; the runner uses https for anything but a local address.`);
  };
  const checked = async (url: URL): Promise<void> => { try { await check(url); } catch (e) { logLine('egress.refused', { host: bare(url.hostname) }); throw e; } };
  return async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    await checked(url);
    const res = await fetch(input, { ...init, redirect: 'manual' });
    const location = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && location) await checked(new URL(location, url));
    return res;
  };
}
