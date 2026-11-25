import { randomUUID } from 'node:crypto';
import type { ServiceDefinition } from '../../../definition.ts';
import type { CodeConnector, ConnectorContext } from '../../connector.ts';
import { folder, Imap } from './imap.ts';
import { oneLine } from './lines.ts';
import { parseMessage } from './mime.ts';
import { addresses, message, sendMail } from './smtp.ts';

const HOST = { pattern: '^[a-z0-9-]+(\\.[a-z0-9-]+)*$' };
const PORT = { pattern: '^[0-9]{1,5}$' };
const str = (title: string) => ({ type: 'string' as const, title });
const UID = { type: 'integer' as const, title: 'Message UID (from List messages)' };
const FOLDER = str('Folder (INBOX if empty)');
const act = (id: string, title: string, summary: string, properties: Record<string, object>, required: string[], extra: Record<string, unknown> = {}) =>
  ({ id, title, summary, method: 'POST' as const, path: '/', input: { type: 'object' as const, properties, required }, ...extra });

const definition = {
  id: 'email-imap-smtp', name: 'Email (IMAP and SMTP)', category: 'communication', icon: 'mail', docs: 'https://www.rfc-editor.org/rfc/rfc9051',
  summary: 'Send mail and read, mark and delete messages in any mailbox that offers IMAP and SMTP, with an app password.',
  baseUrl: '{imap_host}', transport: 'code',
  settings: {
    imap_host: { label: 'IMAP server', ...HOST, example: 'imap.example.com' },
    imap_port: { label: 'IMAP port', ...PORT, example: '993' },
    smtp_host: { label: 'SMTP server', ...HOST, example: 'smtp.example.com' },
    smtp_port: { label: 'SMTP port', ...PORT, example: '465' },
    tls: { label: 'Encryption (implicit, starttls or off)', pattern: '^(implicit|starttls|off)$', example: 'implicit' },
    from: { label: 'Send as (your address)', pattern: '^[^\\s<>()",;:@]+@[a-z0-9-]+(\\.[a-z0-9-]+)+$', example: 'me@example.com' },
  },
  auth: { kind: 'basic', labels: { username: 'Mailbox user name', password: 'App password' } },
  setup: { console: 'https://www.rfc-editor.org/rfc/rfc9051', steps: [
    'In your mail provider, turn on IMAP and create an app password for ERZA instead of using your main password.',
    'Find the IMAP and SMTP server names and ports in the provider help: usually 993 and 465 with implicit encryption, or 143 and 587 with STARTTLS.',
    'Plain text (off) is allowed only to a mail server on your own private network.',
  ] },
  network: { hosts: ['{imap_host}', '{smtp_host}'], privateHosts: true },
  limits: { buckets: { default: { perMinute: 30 } }, concurrent: 1 },
  actions: [
    act('send-mail', 'Send mail', 'Sends a plain-text message from your address to the given recipients over SMTP.', { to: str('To (comma-separated)'), cc: str('Cc (comma-separated)'), subject: str('Subject'), text: str('Message') }, ['to', 'subject', 'text'], { risky: 'send' }),
    act('list-messages', 'List messages', "Lists messages in a folder newer than a UID, with sender, subject and date as their senders wrote them.", { folder: FOLDER, since_uid: { type: 'integer', title: 'Only after this UID' } }, [], { untrusted: true }),
    act('get-message', 'Read a message', 'Reads the text of one message and lists its attachments by name, type and size.', { folder: FOLDER, uid: UID }, ['uid'], { untrusted: true }),
    act('mark-message', 'Mark a message', 'Marks one message as read, unread, flagged or not flagged, without moving it.', { folder: FOLDER, uid: UID, mark: { type: 'string', title: 'Mark', enum: ['read', 'unread', 'flagged', 'unflagged'] } }, ['uid', 'mark']),
    act('delete-message', 'Move a message to the trash', 'Copies a message to the trash folder and flags it deleted, without erasing it for good.', { folder: FOLDER, uid: UID, trash: str('Trash folder (Trash if empty)') }, ['uid'], { risky: 'delete' }),
  ],
  triggers: [{ kind: 'polling', id: 'new-message', title: 'New message', summary: 'Starts for each message that arrives in the inbox after the workflow was switched on.', request: { path: '/' }, idPath: 'uid' }],
} as unknown as ServiceDefinition;

const MARKS: Record<string, string> = { read: '+FLAGS (\\Seen)', unread: '-FLAGS (\\Seen)', flagged: '+FLAGS (\\Flagged)', unflagged: '-FLAGS (\\Flagged)' };
const HEADERS = 'BODY.PEEK[HEADER.FIELDS (SUBJECT FROM DATE MESSAGE-ID)]';

async function withImap<T>(ctx: ConnectorContext, work: (m: Imap) => Promise<T>): Promise<T> {
  const m = await Imap.open(ctx);
  try { return await work(m); } finally { m.close(); }
}

const uidOf = (v: unknown) => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw new Error('The UID must be a whole number.'); return n; };
const summary = (x: { uid: number; flags: string[]; data: Buffer | null }) => ({ uid: x.uid, seen: x.flags.includes('\\Seen'), ...parseMessage(x.data?.toString('utf8') ?? '').headers });

async function newest(m: Imap, after: number, cap: number) {
  const uids = (await m.search(after)).slice(-cap);
  return (await m.messages(uids, HEADERS)).map(summary).sort((a, b) => a.uid - b.uid);
}

export const emailImapSmtp: CodeConnector = {
  definition,
  async run(action, input, ctx) {
    const cap = ctx.limits.items;
    if (action === 'send-mail') {
      const from = oneLine(ctx.settings.from, 'The sender');
      const to = addresses(input.to, cap, 'A recipient');
      const cc = addresses(input.cc, cap, 'A recipient');
      if (!to.length) throw new Error('Give at least one recipient.');
      const data = message({ from, to, cc, subject: oneLine(input.subject, 'The subject'), text: String(input.text ?? ''), id: `${randomUUID()}@erza.local`, now: new Date() });
      if (Buffer.byteLength(data) > ctx.limits.sendBytes) throw new Error(`The message is larger than ${ctx.limits.sendBytes} bytes.`);
      await sendMail(ctx, { from, to, cc, data });
      return { output: { sent: true, recipients: to.length + cc.length } };
    }
    return { output: await withImap(ctx, async (m) => {
      const box = folder(input.folder, 'INBOX');
      switch (action) {
        case 'list-messages': await m.select(box, true); return { messages: await newest(m, Number(input.since_uid ?? 0), cap) };
        case 'get-message': {
          await m.select(box, true);
          const [got] = await m.messages([uidOf(input.uid)], 'BODY.PEEK[]');
          if (!got?.data) throw new Error('There is no message with that UID in the folder.');
          const p = parseMessage(got.data.toString('utf8'));
          return { uid: got.uid, ...p.headers, text: p.text, attachments: p.attachments };
        }
        case 'mark-message': {
          const how = MARKS[String(input.mark)];
          if (!how) throw new Error('The mark must be read, unread, flagged or unflagged.');
          await m.select(box, false);
          await m.run(`UID STORE ${uidOf(input.uid)} ${how}`);
          return { ok: true };
        }
        case 'delete-message': {
          await m.select(box, false);
          const uid = uidOf(input.uid);
          const trash = folder(input.trash, 'Trash');
          await m.run(`UID COPY ${uid} ${trash}`);
          await m.run(`UID STORE ${uid} +FLAGS (\\Deleted)`);
          return { ok: true, movedTo: trash.slice(1, -1) };
        }
        default: throw new Error(`Email has no action ${action}.`);
      }
    }) };
  },
  // The cursor is UIDVALIDITY:last UID; a changed UIDVALIDITY means old UIDs mean nothing now, so the Poller starts over.
  async poll(trigger, cursor, ctx) {
    if (trigger !== 'new-message') throw new Error(`Email has no trigger ${trigger}.`);
    return withImap(ctx, async (m) => {
      const box = await m.select('"INBOX"', true);
      if (!cursor) return { items: [], next: `${box.validity}:${Math.max(0, box.next - 1)}` };
      const [validity, last] = cursor.split(':');
      if (validity !== box.validity) return 'gone';
      const items = await newest(m, Number(last), ctx.limits.items);
      return { items, next: `${box.validity}:${items.length ? items[items.length - 1]!.uid : Number(last)}` };
    });
  },
};
