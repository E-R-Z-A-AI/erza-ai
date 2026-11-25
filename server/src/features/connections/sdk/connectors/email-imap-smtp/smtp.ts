import type { ConnectorContext, ConnectorSocket } from '../../connector.ts';
import { LineReader, oneLine } from './lines.ts';

const ADDRESS = /^[^\s<>()"',;:\\@]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
const LINE = 76;

export function addresses(v: unknown, cap: number, what: string): string[] {
  const list = (Array.isArray(v) ? v : String(v ?? '').split(',')).map((x) => oneLine(x, what).trim()).filter(Boolean);
  if (list.length > cap) throw new Error(`At most ${cap} recipients may be given.`);
  for (const a of list) if (!ADDRESS.test(a)) throw new Error(`${a} is not a mail address.`);
  return list;
}

const encodedWord = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);
const wrap = (b64: string) => b64.match(new RegExp(`.{1,${LINE}}`, 'g'))?.join('\r\n') ?? '';

export function message(m: { from: string; to: string[]; cc: string[]; subject: string; text: string; id: string; now: Date }): string {
  return [
    `From: ${m.from}`, `To: ${m.to.join(', ')}`, ...(m.cc.length ? [`Cc: ${m.cc.join(', ')}`] : []), `Subject: ${encodedWord(m.subject)}`,
    `Date: ${m.now.toUTCString().replace('GMT', '+0000')}`, `Message-ID: <${m.id}>`, 'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', wrap(Buffer.from(m.text, 'utf8').toString('base64')), '',
  ].join('\r\n');
}

async function reply(r: LineReader): Promise<{ code: number; lines: string[] }> {
  const lines: string[] = [];
  for (;;) {
    const l = await r.line();
    lines.push(l.slice(4));
    if (l[3] !== '-') return { code: Number(l.slice(0, 3)), lines };
  }
}

async function expect(r: LineReader, sock: ConnectorSocket, cmd: string | null, ok: number[], what: string): Promise<string[]> {
  if (cmd !== null) await sock.write(`${cmd}\r\n`);
  const got = await reply(r);
  if (!ok.includes(got.code)) throw new Error(`The mail server refused ${what}: ${got.code} ${got.lines.join(' ').slice(0, 200)}`);
  return got.lines;
}

// One message per connection; STARTTLS that the server does not offer fails and never falls back to plain text.
export async function sendMail(ctx: ConnectorContext, m: { from: string; to: string[]; cc: string[]; data: string }): Promise<void> {
  const tls = ctx.settings.tls === 'implicit' ? 'implicit' : ctx.settings.tls === 'off' ? 'off' : 'starttls';
  const user = oneLine(ctx.secret('username'), 'The user name');
  const pass = oneLine(ctx.secret('password'), 'The password');
  const sock = await ctx.net.connect({ host: ctx.settings.smtp_host ?? '', port: Number(ctx.settings.smtp_port), tls });
  const r = new LineReader(sock);
  try {
    await expect(r, sock, null, [220], 'the connection');
    let caps = await expect(r, sock, 'EHLO erza.local', [250], 'EHLO');
    if (tls === 'starttls') {
      if (!caps.some((c) => /^STARTTLS\b/i.test(c))) throw new Error('The mail server does not offer STARTTLS, so nothing was sent.');
      await expect(r, sock, 'STARTTLS', [220], 'STARTTLS');
      r.drop();
      await sock.upgradeTls();
      caps = await expect(r, sock, 'EHLO erza.local', [250], 'EHLO');
    }
    if (!caps.some((c) => /^AUTH\b.*\bPLAIN\b/i.test(c))) throw new Error('The mail server does not offer a plain login over this connection.');
    const plain = Buffer.from(`\0${user}\0${pass}`, 'utf8').toString('base64');
    // The login line is a secret form of its own: a server that echoes it in an error must not leak it.
    ctx.conceal(plain);
    await expect(r, sock, `AUTH PLAIN ${plain}`, [235], 'the login');
    await expect(r, sock, `MAIL FROM:<${m.from}>`, [250], 'the sender');
    for (const to of [...m.to, ...m.cc]) await expect(r, sock, `RCPT TO:<${to}>`, [250, 251], `the recipient ${to}`);
    await expect(r, sock, 'DATA', [354], 'DATA');
    // A line that starts with a dot gets a second one, so the text cannot end the message early.
    await sock.write(`${m.data.replace(/^\./gm, '..')}\r\n.\r\n`);
    await expect(r, sock, null, [250], 'the message');
    await sock.write('QUIT\r\n').catch(() => undefined);
  } finally { sock.close(); }
}
