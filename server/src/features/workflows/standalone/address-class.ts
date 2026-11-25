import { BlockList, isIP } from 'node:net';

export type AddressClass = 'public' | 'private' | 'forbidden';

const lists = (rules: [string, number, 'ipv4' | 'ipv6'][]) => {
  const l = new BlockList();
  for (const [net, prefix, family] of rules) l.addSubnet(net, prefix, family);
  return l;
};

// Never reachable, opt-in or not: metadata, link-local, unspecified, multicast, reserved, broadcast.
const FORBIDDEN = lists([
  ['0.0.0.0', 8, 'ipv4'], ['169.254.0.0', 16, 'ipv4'], ['224.0.0.0', 3, 'ipv4'], ['100.100.100.200', 32, 'ipv4'],
  ['::', 128, 'ipv6'], ['fe80::', 10, 'ipv6'], ['ff00::', 8, 'ipv6'], ['fd00:ec2::254', 128, 'ipv6'],
  ['2001::', 32, 'ipv6'], ['64:ff9b:1::', 48, 'ipv6'],
]);
// This machine and the local network: refused unless the host is on the owner's private list.
const PRIVATE = lists([
  ['127.0.0.0', 8, 'ipv4'], ['10.0.0.0', 8, 'ipv4'], ['172.16.0.0', 12, 'ipv4'], ['192.168.0.0', 16, 'ipv4'],
  ['100.64.0.0', 10, 'ipv4'], ['192.0.0.0', 24, 'ipv4'], ['198.18.0.0', 15, 'ipv4'],
  ['::1', 128, 'ipv6'], ['fc00::', 7, 'ipv6'], ['fec0::', 10, 'ipv6'],
]);

function v6Bytes(ip: string): number[] | null {
  let s = ip.toLowerCase();
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (dotted) {
    const p = dotted[1]!.split('.').map(Number);
    s = `${s.slice(0, -dotted[1]!.length)}${((p[0]! << 8) | p[1]!).toString(16)}:${((p[2]! << 8) | p[3]!).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = 8 - head.length - tail.length;
  if (halves.length === 1 ? fill !== 0 : fill < 1) return null;
  const groups = [...head, ...Array<string>(halves.length === 2 ? fill : 0).fill('0'), ...tail];
  const out: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    const n = Number.parseInt(g, 16);
    out.push(n >> 8, n & 255);
  }
  return out;
}

// An IPv6 form that carries an IPv4 address (mapped, translated, compatible, NAT64, 6to4) is judged as that IPv4 address.
function embeddedV4(b: number[]): string | null {
  const zeros = (to: number) => b.slice(0, to).every((x) => x === 0);
  const at = (i: number) => b.slice(i, i + 4).join('.');
  if (zeros(10) && b[10] === 255 && b[11] === 255) return at(12);
  if (zeros(8) && b[8] === 255 && b[9] === 255 && b[10] === 0 && b[11] === 0) return at(12);
  if (zeros(12) && !(b[12] === 0 && b[13] === 0 && b[14] === 0 && b[15]! <= 1)) return at(12);
  if (b[0] === 0 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && b.slice(4, 12).every((x) => x === 0)) return at(12);
  if (b[0] === 0x20 && b[1] === 0x02) return at(2);
  return null;
}

export function classifyAddress(ip: string): AddressClass {
  const family = isIP(ip);
  if (family === 4) return FORBIDDEN.check(ip, 'ipv4') ? 'forbidden' : PRIVATE.check(ip, 'ipv4') ? 'private' : 'public';
  if (family !== 6) return 'forbidden';
  const bytes = v6Bytes(ip);
  if (!bytes) return 'forbidden';
  const inner = embeddedV4(bytes);
  if (inner) return classifyAddress(inner);
  return FORBIDDEN.check(ip, 'ipv6') ? 'forbidden' : PRIVATE.check(ip, 'ipv6') ? 'private' : 'public';
}

// This computer itself: 127/8 and ::1, also inside an IPv6 form that carries an IPv4 address.
export function isLoopback(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return ip.startsWith('127.');
  if (family !== 6) return false;
  const bytes = v6Bytes(ip);
  if (!bytes) return false;
  const inner = embeddedV4(bytes);
  return inner ? isLoopback(inner) : bytes.slice(0, 15).every((x) => x === 0) && bytes[15] === 1;
}

// The IPv4 address an IPv6 form carries (mapped, translated, compatible, NAT64, 6to4), or null.
export function embeddedIPv4(ip: string): string | null {
  if (isIP(ip) !== 6) return null;
  const bytes = v6Bytes(ip);
  return bytes ? embeddedV4(bytes) : null;
}
