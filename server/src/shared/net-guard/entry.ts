import { BlockList, isIP } from 'node:net';

type Family = 'ipv4' | 'ipv6';
export interface NetworkEntry { cidr: string; range: string; port?: number }

const block = (rules: [string, number, Family][]) => {
  const l = new BlockList();
  for (const [net, bits, family] of rules) l.addSubnet(net, bits, family);
  return l;
};
// The private ranges a project may open to its sandboxed agents: protocol constants, not settings.
export const OPENABLE_RANGES: [string, number, Family][] = [['10.0.0.0', 8, 'ipv4'], ['172.16.0.0', 12, 'ipv4'], ['192.168.0.0', 16, 'ipv4'], ['100.64.0.0', 10, 'ipv4'], ['fc00::', 7, 'ipv6']];
export const LINK_LOCAL_RANGES = ['169.254.0.0/16', 'fe80::/10'];
const LOOPBACK = block([['127.0.0.0', 8, 'ipv4'], ['::1', 128, 'ipv6']]);
const LINK_LOCAL = block([['169.254.0.0', 16, 'ipv4'], ['fe80::', 10, 'ipv6']]);

const ADDRESS = [/^\[([^\]]+)\](?::(\d{1,5}))?$/, /^([\d.]+(?:\/\d{1,2})?)(?::(\d{1,5}))?$/, /^([0-9a-f:]+(?:\/\d{1,3})?)()$/i];

// One private address or range, with an optional port, as a project lists it; a string says why it is not one.
export function networkEntry(text: string): NetworkEntry | string {
  const t = text.trim();
  const m = ADDRESS.map((r) => r.exec(t)).find((x) => x !== null);
  const usage = `${t} is not an address: write 10.0.0.5, 10.0.0.0/24, 10.0.0.5:5432 or [fd00::1]:80.`;
  if (!m) return usage;
  const [address, bits] = m[1]!.split('/');
  const family = isIP(address!);
  const max = family === 6 ? 128 : 32;
  const prefix = bits === undefined ? max : Number(bits);
  if (!family || !(prefix >= 0 && prefix <= max)) return usage;
  const kind: Family = family === 6 ? 'ipv6' : 'ipv4';
  if (LOOPBACK.check(address!, kind)) return `${t} is this computer, whose own ports a sandboxed agent already reaches.`;
  if (LINK_LOCAL.check(address!, kind)) return `${t} is a link-local or metadata address, which a sandboxed agent never reaches.`;
  const range = OPENABLE_RANGES.find(([net, b, f]) => f === kind && prefix >= b && block([[net, b, f]]).check(address!, kind));
  if (!range) return `${t} is not a private address (10.x, 172.16-31.x, 192.168.x, 100.64-127.x or fc00::/7); public addresses are reachable already.`;
  const port = m[2] ? Number(m[2]) : undefined;
  if (port !== undefined && !(port >= 1 && port <= 65535)) return `${t} names port ${port}; a port is 1 to 65535.`;
  return { cidr: `${address}/${prefix}`, range: `${range[0]}/${range[1]}`, ...(port ? { port } : {}) };
}
