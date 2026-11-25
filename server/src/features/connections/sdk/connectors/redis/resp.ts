import type { ConnectorSocket } from '../../connector.ts';

export type Reply = string | number | null | Buffer | Reply[] | { error: string };

const CRLF = Buffer.from('\r\n');

// Every argument is length-prefixed, so a CR or LF inside a key or value cannot end the frame early.
export function encode(args: (string | Buffer)[]): Buffer {
  const parts: Buffer[] = [Buffer.from(`*${args.length}\r\n`)];
  for (const a of args) {
    const b = typeof a === 'string' ? Buffer.from(a, 'utf8') : a;
    parts.push(Buffer.from(`$${b.length}\r\n`), b, CRLF);
  }
  return Buffer.concat(parts);
}

export class RespReader {
  private buf = Buffer.alloc(0);
  private readonly sock: ConnectorSocket;
  constructor(sock: ConnectorSocket) { this.sock = sock; }

  private async more(): Promise<void> {
    const chunk = await this.sock.read(Number.MAX_SAFE_INTEGER);
    if (chunk === null) throw new Error('Redis closed the connection.');
    this.buf = Buffer.concat([this.buf, chunk]);
  }

  private async line(): Promise<string> {
    for (;;) {
      const at = this.buf.indexOf(CRLF);
      if (at >= 0) { const l = this.buf.subarray(0, at).toString('utf8'); this.buf = this.buf.subarray(at + CRLF.length); return l; }
      await this.more();
    }
  }

  private async bytes(n: number): Promise<Buffer> {
    while (this.buf.length < n + CRLF.length) await this.more();
    const out = this.buf.subarray(0, n);
    this.buf = this.buf.subarray(n + CRLF.length);
    return out;
  }

  async reply(): Promise<Reply> {
    const l = await this.line();
    const rest = l.slice(1);
    switch (l[0]) {
      case '+': return rest;
      case '-': return { error: rest };
      case ':': return Number(rest);
      case '$': { const n = Number(rest); return n < 0 ? null : this.bytes(n); }
      case '*': {
        const n = Number(rest);
        if (n < 0) return null;
        const out: Reply[] = [];
        for (let i = 0; i < n; i++) out.push(await this.reply());
        return out;
      }
      default: throw new Error('Redis sent something that is not a RESP reply.');
    }
  }
}

export const isError = (r: Reply): r is { error: string } => typeof r === 'object' && r !== null && !Buffer.isBuffer(r) && !Array.isArray(r);
