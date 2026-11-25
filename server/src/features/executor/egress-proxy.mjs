import dns from 'node:dns';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';

const lists = (rules) => { const l = new net.BlockList(); for (const [ip, bits, family] of rules) l.addSubnet(ip, bits, family); return l; };
const FORBIDDEN = lists([
  ['0.0.0.0', 8, 'ipv4'], ['169.254.0.0', 16, 'ipv4'], ['224.0.0.0', 3, 'ipv4'], ['100.100.100.200', 32, 'ipv4'],
  ['::', 128, 'ipv6'], ['fe80::', 10, 'ipv6'], ['ff00::', 8, 'ipv6'], ['fd00:ec2::254', 128, 'ipv6'], ['2001::', 32, 'ipv6'], ['64:ff9b:1::', 48, 'ipv6'],
]);
const PRIVATE = lists([
  ['127.0.0.0', 8, 'ipv4'], ['10.0.0.0', 8, 'ipv4'], ['172.16.0.0', 12, 'ipv4'], ['192.168.0.0', 16, 'ipv4'],
  ['100.64.0.0', 10, 'ipv4'], ['192.0.0.0', 24, 'ipv4'], ['198.18.0.0', 15, 'ipv4'],
  ['::1', 128, 'ipv6'], ['fc00::', 7, 'ipv6'], ['fec0::', 10, 'ipv6'],
]);

// Kept equal to shared/net-guard/classify.ts by tests/unit/egress-proxy-private.test.ts; this file is mounted alone into the container.
function v6Bytes(ip) {
  let s = ip.toLowerCase();
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (dotted) {
    const p = dotted[1].split('.').map(Number);
    s = `${s.slice(0, -dotted[1].length)}${((p[0] << 8) | p[1]).toString(16)}:${((p[2] << 8) | p[3]).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = 8 - head.length - tail.length;
  if (halves.length === 1 ? fill !== 0 : fill < 1) return null;
  const groups = [...head, ...Array(halves.length === 2 ? fill : 0).fill('0'), ...tail];
  const out = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    const n = Number.parseInt(g, 16);
    out.push(n >> 8, n & 255);
  }
  return out;
}
function embeddedV4(b) {
  const zeros = (to) => b.slice(0, to).every((x) => x === 0);
  const at = (i) => b.slice(i, i + 4).join('.');
  if (zeros(10) && b[10] === 255 && b[11] === 255) return at(12);
  if (zeros(8) && b[8] === 255 && b[9] === 255 && b[10] === 0 && b[11] === 0) return at(12);
  if (zeros(12) && !(b[12] === 0 && b[13] === 0 && b[14] === 0 && b[15] <= 1)) return at(12);
  if (b[0] === 0 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && b.slice(4, 12).every((x) => x === 0)) return at(12);
  if (b[0] === 0x20 && b[1] === 0x02) return at(2);
  return null;
}
export function addressClass(ip) {
  const family = net.isIP(ip);
  if (family === 4) return FORBIDDEN.check(ip, 'ipv4') ? 'forbidden' : PRIVATE.check(ip, 'ipv4') ? 'private' : 'public';
  if (family !== 6) return 'forbidden';
  const bytes = v6Bytes(ip);
  if (!bytes) return 'forbidden';
  const inner = embeddedV4(bytes);
  if (inner) return addressClass(inner);
  return FORBIDDEN.check(ip, 'ipv6') ? 'forbidden' : PRIVATE.check(ip, 'ipv6') ? 'private' : 'public';
}

const bare = (host) => host.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
const entry = (text) => {
  const m = /^\[([^\]]*)\](?::(\d+))?$/.exec(text) ?? /^([^:]*)(?::(\d+))?$/.exec(text);
  return m ? (m[2] ? `${bare(m[1])}:${m[2]}` : bare(m[1])) : text.toLowerCase();
};
const parse = (text) => text.split(/[,\r\n]+/).map((h) => entry(h.trim())).filter(Boolean);
const listFrom = (value, file) => {
  if (!process.env[file]) return () => parse(process.env[value] ?? '');
  return () => { try { return parse(fs.readFileSync(process.env[file], 'utf8')); } catch { return []; } };
};
// A pooled proxy starts with no hosts; the host writes them just before the one run that uses it.
const allowed = listFrom('PROXY_ALLOW', 'PROXY_ALLOW_FILE');
const privateHosts = listFrom('PROXY_PRIVATE', 'PROXY_PRIVATE_FILE');
const permitted = (host, port) => { const allow = allowed(); const h = bare(host); return allow.includes(h) || allow.includes(`${h}:${port}`); };
const privateOk = (host, port) => { const list = privateHosts(); const h = bare(host); return list.includes(h) || list.includes(`${h}:${port}`); };
const refusedPorts = (process.env.PROXY_REFUSED_PORTS ?? '').split(',').map((p) => p.trim()).filter(Boolean);

class Refused extends Error {}
const judge = (host, ip, port) => {
  const kind = addressClass(ip);
  if (kind === 'forbidden') throw new Refused(`${host} is an address ERZA never reaches.`);
  if (kind === 'private' && refusedPorts.includes(String(port))) throw new Refused(`${host}:${port} is ERZA's own port, which a step never reaches.`);
  if (kind === 'private' && !privateOk(host, port)) throw new Refused(`${host} is a private address. List it under the project's private hosts to allow it.`);
};
const literal = (host, port) => { const ip = bare(host); if (net.isIP(ip)) judge(host, ip, port); };
const lookupFor = (port) => (host, options, cb) => dns.lookup(host, options, (e, address, family) => {
  const all = Array.isArray(address) ? address.map((a) => a.address) : address ? [address] : [];
  let refused = null;
  try { for (const ip of all) judge(host, ip, port); } catch (error) { refused = error; }
  cb(e ?? refused, address, family);
});
const refusal = (e) => (e instanceof Refused ? e.message : null);

const server = http.createServer((req, res) => {
  let url;
  try { url = new URL(req.url); } catch { res.writeHead(400).end('absolute URL needed'); return; }
  const port = url.port || '80';
  if (url.protocol !== 'http:' || !permitted(url.hostname, port)) { res.writeHead(403).end('host not granted'); return; }
  try { literal(url.hostname, port); } catch (e) { res.writeHead(403).end(refusal(e)); return; }
  const up = http.request({ host: bare(url.hostname), port, path: url.pathname + url.search, method: req.method, headers: req.headers, lookup: lookupFor(port) }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  up.on('error', (e) => { if (!res.headersSent) res.writeHead(refusal(e) ? 403 : 502); res.end(refusal(e) ?? undefined); });
  req.pipe(up);
});

server.on('connect', (req, socket, head) => {
  let url;
  try { url = new URL(`http://${req.url}`); } catch { socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); return; }
  const host = url.hostname;
  const port = url.port || '443';
  const deny = (why) => socket.end(`HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\n\r\n${why}`);
  if (!permitted(host, port)) { deny('host not granted'); return; }
  try { literal(host, port); } catch (e) { deny(refusal(e)); return; }
  const up = net.connect({ host: bare(host), port: Number(port), lookup: lookupFor(port) }, () => { socket.write('HTTP/1.1 200 Connection Established\r\n\r\n'); up.write(head); up.pipe(socket); socket.pipe(up); });
  up.on('error', (e) => { const why = refusal(e); if (why) deny(why); else socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); });
  socket.on('error', () => up.destroy());
});

if (process.env.PROXY_PORT) server.listen(Number(process.env.PROXY_PORT), () => console.log('ready'));
