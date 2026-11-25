import { readTruncated } from '../../../shared/read-capped.ts';
import type { ConnectorSocket, NetGateway } from './connector.ts';
import type { HostGuard } from './host-guard.ts';
import { PinnedSocket, type Budget } from './socket.ts';

export interface NetCaps { timeoutMs: number; responseChars: number; sockets: number; socketBytes: number; tlsUpgradeMs: number }

// Every way a code connector reaches the network; close() ends every socket it opened.
export function createNetGateway(a: { guard: HostGuard; fetchFn: typeof fetch; caps: NetCaps; signal: AbortSignal }): NetGateway & { close(): void } {
  const open: ConnectorSocket[] = [];
  const budget: Budget = { used: 0, max: a.caps.socketBytes };
  const close = () => { for (const s of open) s.close(); };
  a.signal.addEventListener('abort', close, { once: true });
  return {
    async fetch(url, init = {}) {
      const u = new URL(url);
      if (u.protocol !== 'https:') a.guard.refuse(u.hostname, 'a code connector calls HTTPS addresses only');
      if (u.username || u.password) a.guard.refuse(u.hostname, 'an address with a user name or password in it is not allowed');
      a.guard.rule(u.hostname);
      const res = await a.fetchFn(u.href, { method: init.method ?? 'GET', headers: init.headers ?? {}, ...(init.body === undefined ? {} : { body: init.body }), redirect: 'manual', signal: AbortSignal.any([a.signal, AbortSignal.timeout(a.caps.timeoutMs)]) });
      const raw = await readTruncated(res.body, a.caps.responseChars, a.caps.timeoutMs);
      let body: unknown = raw;
      if ((res.headers.get('content-type') ?? '').includes('json')) { try { body = JSON.parse(raw); } catch { /* kept as text */ } }
      return { status: res.status, headers: (n) => res.headers.get(n) ?? undefined, body };
    },
    async connect(t) {
      if (open.length >= a.caps.sockets) throw new Error(`A code connector may open ${a.caps.sockets} connections in one call.`);
      const r = a.guard.rule(t.host);
      const pinned = await a.guard.check({ host: t.host, port: t.port });
      if (t.tls === 'off' && !(r.privateOk && pinned.private)) a.guard.refuse(pinned.host, 'a public address, so the connection must be encrypted');
      const s = await PinnedSocket.open({ host: pinned.host, address: pinned.address, port: t.port, tls: t.tls === 'implicit', budget, timeoutMs: a.caps.timeoutMs, upgradeMs: a.caps.tlsUpgradeMs });
      open.push(s);
      if (a.signal.aborted) close();
      return s;
    },
    close,
  };
}
