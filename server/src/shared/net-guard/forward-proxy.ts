import { randomBytes, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import { ListableRefusal, type NetGuard } from './guard.ts';

export interface ForwardProxyOptions {
  guard: NetGuard;
  // A refusal by name before any lookup (the project's own host lists), or null.
  refuse?: (url: URL) => string | null;
  // listable: the owner can allow it by listing the host under the project's private hosts.
  onRefused?: (host: string, why: string, listable: boolean) => void;
  // A name only this proxy answers, with this text: proof that the browser really sends its traffic here.
  canary?: { host: string; token: string };
}

export interface ForwardProxy { server: string; username: string; password: string; close(): Promise<void> }

const HOP = new Set(['proxy-authorization', 'proxy-connection', 'connection', 'keep-alive', 'te', 'trailer', 'upgrade']);

const same = (a: string, b: string) => { const x = Buffer.from(a); const y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

// One proxy per browser session, on loopback with its own random credentials: the browser's only way out.
// Every connection is judged after the name is resolved here, and goes to the address that was judged.
export async function startForwardProxy(o: ForwardProxyOptions): Promise<ForwardProxy> {
  const username = randomBytes(12).toString('hex');
  const password = randomBytes(24).toString('hex');
  const expected = `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
  const authed = (req: http.IncomingMessage) => same(String(req.headers['proxy-authorization'] ?? ''), expected);
  const sockets = new Set<net.Socket>();

  const judge = async (url: URL) => {
    const named = o.refuse?.(url);
    if (named) throw new Error(named);
    return o.guard.pin(url);
  };
  const refused = (host: string, e: unknown) => { const why = e instanceof Error ? e.message : String(e); o.onRefused?.(host, why, e instanceof ListableRefusal); return why; };

  const server = http.createServer(async (req, res) => {
    if (!authed(req)) { res.writeHead(407, { 'proxy-authenticate': 'Basic realm="erza"' }).end(); return; }
    let url: URL;
    try { url = new URL(req.url ?? ''); } catch { res.writeHead(400).end('An absolute address is needed.'); return; }
    if (o.canary && url.hostname === o.canary.host) { res.writeHead(200, { 'content-type': 'text/plain' }).end(o.canary.token); return; }
    if (url.protocol !== 'http:') { res.writeHead(403).end(refused(url.hostname, new Error(`${url.protocol} is not allowed through the browser proxy.`))); return; }
    let address: string;
    try { ({ address } = await judge(url)); } catch (e) { res.writeHead(403, { 'content-type': 'text/plain' }).end(refused(url.hostname, e)); return; }
    const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !HOP.has(k)));
    const up = http.request({ host: address, port: url.port || 80, path: `${url.pathname}${url.search}`, method: req.method, headers: { ...headers, host: url.host } }, (r) => {
      res.writeHead(r.statusCode ?? 502, Object.fromEntries(Object.entries(r.headers).filter(([k]) => !HOP.has(k))));
      r.pipe(res);
    });
    up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    req.pipe(up);
  });

  server.on('connect', async (req: http.IncomingMessage, socket: net.Socket, head: Buffer) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => socket.destroy());
    if (!authed(req)) { socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="erza"\r\nContent-Length: 0\r\n\r\n'); return; }
    let url: URL;
    try { url = new URL(`https://${req.url}/`); } catch { socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); return; }
    let address: string;
    try { ({ address } = await judge(url)); } catch (e) {
      const why = refused(url.hostname, e);
      socket.end(`HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(why)}\r\n\r\n${why}`);
      return;
    }
    const up = net.connect({ host: address, port: Number(url.port || 443) }, () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) up.write(head);
      up.pipe(socket);
      socket.pipe(up);
    });
    sockets.add(up);
    up.on('close', () => { sockets.delete(up); socket.destroy(); });
    up.on('error', () => { if (!socket.destroyed) socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); });
    socket.on('close', () => up.destroy());
  });
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  server.on('clientError', (_e, s) => s.destroy());

  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', () => resolve()); });
  const { port } = server.address() as net.AddressInfo;
  return {
    server: `http://127.0.0.1:${port}`, username, password,
    close: () => new Promise<void>((resolve) => { for (const s of sockets) s.destroy(); server.close(() => resolve()); }),
  };
}
