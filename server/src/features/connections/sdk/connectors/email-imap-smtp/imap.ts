import type { ConnectorContext, ConnectorSocket } from '../../connector.ts';
import { LineReader, oneLine } from './lines.ts';

export interface Untagged { text: string; literals: Buffer[] }
export interface Mailbox { validity: string; next: number }

// Folder names are plain ASCII in wave 1; modified UTF-7 names are refused rather than guessed.
const FOLDER = /^[\x20-\x21\x23-\x5b\x5d-\x7e]{1,200}$/;
export const folder = (v: unknown, fallback: string): string => {
  const f = String(v ?? '') || fallback;
  if (!FOLDER.test(f)) throw new Error(`The folder name ${f.slice(0, 40)} is not supported; use a plain ASCII name.`);
  return `"${f}"`;
};
const quoted = (v: string) => `"${v.replace(/[\\"]/g, (c) => `\\${c}`)}"`;

export class Imap {
  private readonly sock: ConnectorSocket;
  private readonly r: LineReader;
  private n = 0;
  private constructor(sock: ConnectorSocket) { this.sock = sock; this.r = new LineReader(sock); }

  static async open(ctx: ConnectorContext): Promise<Imap> {
    const tls = ctx.settings.tls === 'implicit' ? 'implicit' : ctx.settings.tls === 'off' ? 'off' : 'starttls';
    const login = `LOGIN ${quoted(oneLine(ctx.secret('username'), 'The user name'))} ${quoted(oneLine(ctx.secret('password'), 'The password'))}`;
    const sock = await ctx.net.connect({ host: ctx.settings.imap_host ?? '', port: Number(ctx.settings.imap_port), tls });
    const imap = new Imap(sock);
    try {
      const hello = await imap.r.line();
      if (!/^\* (OK|PREAUTH)/i.test(hello)) throw new Error('The mail server did not greet ERZA.');
      if (tls === 'starttls') {
        const caps = (await imap.run('CAPABILITY')).map((u) => u.text).join(' ');
        if (!/\bSTARTTLS\b/i.test(caps)) throw new Error('The mail server does not offer STARTTLS, so ERZA did not log in.');
        await imap.run('STARTTLS');
        imap.r.drop();
        await sock.upgradeTls();
      }
      await imap.run(login);
      return imap;
    } catch (e) { sock.close(); throw e; }
  }

  // Sends one tagged command and collects its untagged answers; a line ending in {n} is followed by n bytes.
  async run(command: string): Promise<Untagged[]> {
    const tag = `e${++this.n}`;
    await this.sock.write(`${tag} ${command}\r\n`);
    const out: Untagged[] = [];
    for (;;) {
      let line = await this.r.line();
      const literals: Buffer[] = [];
      for (let m = /\{(\d+)\}$/.exec(line); m; m = /\{(\d+)\}$/.exec(line)) {
        literals.push(await this.r.bytes(Number(m[1])));
        line = `${line}\u0000${await this.r.line()}`;
      }
      if (line.startsWith(`${tag} `)) {
        const status = line.slice(tag.length + 1);
        if (!/^OK\b/i.test(status)) throw new Error(`The mail server refused ${command.split(' ')[0]}: ${status.slice(0, 200)}`);
        return out;
      }
      if (line.startsWith('* ')) out.push({ text: line.slice(2), literals });
    }
  }

  async select(name: string, readOnly: boolean): Promise<Mailbox> {
    const got = await this.run(`${readOnly ? 'EXAMINE' : 'SELECT'} ${name}`);
    const pick = (re: RegExp) => got.map((u) => re.exec(u.text)?.[1]).find(Boolean);
    const validity = pick(/\[UIDVALIDITY (\d+)\]/);
    if (!validity) throw new Error('The mail server gave no UIDVALIDITY for the folder.');
    return { validity, next: Number(pick(/\[UIDNEXT (\d+)\]/) ?? 0) };
  }

  async search(after: number): Promise<number[]> {
    const got = await this.run(`UID SEARCH UID ${after + 1}:*`);
    return got.flatMap((u) => (/^SEARCH\b/i.test(u.text) ? u.text.split(/\s+/).slice(1).map(Number) : [])).filter((n) => Number.isInteger(n) && n > after).sort((a, b) => a - b);
  }

  async messages(uids: number[], what: string): Promise<{ uid: number; flags: string[]; data: Buffer | null }[]> {
    if (!uids.length) return [];
    const got = await this.run(`UID FETCH ${uids.join(',')} (UID FLAGS ${what})`);
    return got.filter((u) => /^\d+ FETCH\b/i.test(u.text)).map((u) => ({ uid: Number(/\bUID (\d+)/i.exec(u.text)?.[1] ?? 0), flags: (/\bFLAGS \(([^)]*)\)/i.exec(u.text)?.[1] ?? '').split(/\s+/).filter(Boolean), data: u.literals[0] ?? null }));
  }

  close(): void { this.sock.write('e0 LOGOUT\r\n').catch(() => undefined).finally(() => this.sock.close()); }
}
