import net from 'node:net';
import tls from 'node:tls';
import type { ConnectorSocket } from './connector.ts';

export interface Budget { used: number; max: number }

// A socket to an address the guard already checked; TLS is verified against the declared name, never the address.
export class PinnedSocket implements ConnectorSocket {
  readonly host: string;
  private sock: net.Socket;
  private queue: Buffer[] = [];
  private ended = false;
  private failure: Error | null = null;
  private wake: (() => void) | null = null;
  private readonly budget: Budget;
  private readonly upgradeMs: number;

  private constructor(host: string, sock: net.Socket, budget: Budget, upgradeMs: number) { this.host = host; this.sock = sock; this.budget = budget; this.upgradeMs = upgradeMs; this.attach(); }

  static async open(t: { host: string; address: string; port: number; tls: boolean; budget: Budget; timeoutMs: number; upgradeMs: number }): Promise<PinnedSocket> {
    const servername = net.isIP(t.host) ? undefined : t.host;
    const sock = t.tls ? tls.connect({ host: t.address, port: t.port, ...(servername ? { servername } : {}) }) : net.connect({ host: t.address, port: t.port });
    await ready(sock, t.tls ? 'secureConnect' : 'connect', t.timeoutMs);
    return new PinnedSocket(t.host, sock, t.budget, t.upgradeMs);
  }

  private attach(): void {
    this.sock.on('data', (c: Buffer) => {
      this.budget.used += c.length;
      if (this.budget.used > this.budget.max) { this.fail(new Error(`The service sent more than ${this.budget.max} bytes in one call.`)); return; }
      this.queue.push(c);
      this.poke();
    });
    this.sock.on('end', () => { this.ended = true; this.poke(); });
    this.sock.on('close', () => { this.ended = true; this.poke(); });
    this.sock.on('error', (e) => this.fail(e));
  }

  private poke(): void { const w = this.wake; this.wake = null; w?.(); }
  private fail(e: Error): void { this.failure ??= e; this.sock.destroy(); this.poke(); }

  async write(data: Uint8Array | string): Promise<void> {
    if (this.failure) throw this.failure;
    await new Promise<void>((resolve, reject) => this.sock.write(data, (e) => (e ? reject(e) : resolve())));
  }

  async read(max: number): Promise<Uint8Array | null> {
    for (;;) {
      if (this.failure) throw this.failure;
      if (this.queue.length) {
        const all = Buffer.concat(this.queue);
        this.queue = all.length > max ? [all.subarray(max)] : [];
        return all.subarray(0, max);
      }
      if (this.ended) return null;
      await new Promise<void>((r) => { this.wake = r; });
    }
  }

  // Bytes that arrived before the handshake are dropped, so a server cannot inject plaintext into the encrypted session.
  async upgradeTls(): Promise<void> {
    if (this.sock instanceof tls.TLSSocket) throw new Error('The connection is already encrypted.');
    this.sock.removeAllListeners('data');
    this.sock.removeAllListeners('end');
    this.sock.removeAllListeners('close');
    this.sock.removeAllListeners('error');
    this.queue = [];
    const servername = net.isIP(this.host) ? undefined : this.host;
    const secure = tls.connect({ socket: this.sock, ...(servername ? { servername } : { host: this.host }) });
    // A failed handshake leaves no listeners on the old socket, so it must fail later reads rather than leave them waiting.
    try { await ready(secure, 'secureConnect', this.upgradeMs); } catch (e) { this.failure ??= e as Error; secure.destroy(); throw e; }
    this.sock = secure;
    this.attach();
  }

  close(): void { this.sock.destroy(); }
}

function ready(sock: net.Socket, event: string, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = timeoutMs > 0 ? setTimeout(() => { sock.destroy(); reject(new Error('The service did not answer in time.')); }, timeoutMs) : null;
    sock.once(event, () => { if (timer) clearTimeout(timer); sock.removeAllListeners('error'); resolve(); });
    sock.once('error', (e) => { if (timer) clearTimeout(timer); reject(e); });
  });
}
