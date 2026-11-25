import type { ConnectorSocket } from '../../connector.ts';

const CRLF = Buffer.from('\r\n');

// Line-oriented reading for SMTP and IMAP, with IMAP literals read by length.
export class LineReader {
  private buf = Buffer.alloc(0);
  private readonly sock: ConnectorSocket;
  constructor(sock: ConnectorSocket) { this.sock = sock; }

  private async more(): Promise<void> {
    const chunk = await this.sock.read(Number.MAX_SAFE_INTEGER);
    if (chunk === null) throw new Error('The mail server closed the connection.');
    this.buf = Buffer.concat([this.buf, chunk]);
  }

  async line(): Promise<string> {
    for (;;) {
      const at = this.buf.indexOf(CRLF);
      if (at >= 0) { const l = this.buf.subarray(0, at).toString('utf8'); this.buf = this.buf.subarray(at + CRLF.length); return l; }
      await this.more();
    }
  }

  async bytes(n: number): Promise<Buffer> {
    while (this.buf.length < n) await this.more();
    const out = this.buf.subarray(0, n);
    this.buf = this.buf.subarray(n);
    return out;
  }

  // Bytes read before a STARTTLS handshake must not survive it.
  drop(): void { this.buf = Buffer.alloc(0); }
}

// CR or LF in a value would start a new command or header line.
export const oneLine = (v: unknown, what: string): string => {
  const s = String(v ?? '');
  if (/[\r\n]/.test(s)) throw new Error(`${what} may not contain a line break.`);
  return s;
};
