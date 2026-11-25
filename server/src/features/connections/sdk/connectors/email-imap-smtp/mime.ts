export interface Parsed { headers: Record<string, string>; text: string; attachments: { name: string; type: string; size: number }[] }

function split(raw: string): { head: Record<string, string>; body: string } {
  const at = raw.search(/\r?\n\r?\n/);
  const headText = at < 0 ? raw : raw.slice(0, at);
  const body = at < 0 ? '' : raw.slice(at).replace(/^\r?\n\r?\n/, '');
  const head: Record<string, string> = {};
  for (const line of headText.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const c = line.indexOf(':');
    if (c > 0) head[line.slice(0, c).trim().toLowerCase()] = line.slice(c + 1).trim();
  }
  return { head, body };
}

const param = (v: string | undefined, name: string) => new RegExp(`${name}\\*?="?([^";]+)"?`, 'i').exec(v ?? '')?.[1];

export function words(v: string): string {
  return v.replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi, (_m, _cs: string, enc: string, data: string) => {
    try { return enc.toLowerCase() === 'b' ? Buffer.from(data, 'base64').toString('utf8') : Buffer.from(data.replace(/_/g, ' ').replace(/=([0-9a-f]{2})/gi, (_x, h: string) => String.fromCharCode(Number.parseInt(h, 16))), 'latin1').toString('utf8'); } catch { return data; }
  });
}

function decode(body: string, encoding: string | undefined): string {
  const e = (encoding ?? '').toLowerCase();
  if (e === 'base64') return Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8');
  if (e === 'quoted-printable') return Buffer.from(body.replace(/=\r?\n/g, '').replace(/=([0-9a-f]{2})/gi, (_x, h: string) => String.fromCharCode(Number.parseInt(h, 16))), 'latin1').toString('utf8');
  return body;
}

// The first text part is the message text; any part with a file name is listed, never fetched or returned.
export function parseMessage(raw: string, depth = 0, out: Parsed = { headers: {}, text: '', attachments: [] }): Parsed {
  const { head, body } = split(raw);
  if (depth === 0) out.headers = { subject: words(head.subject ?? ''), from: words(head.from ?? ''), to: words(head.to ?? ''), date: head.date ?? '', 'message-id': head['message-id'] ?? '' };
  const type = (head['content-type'] ?? 'text/plain').toLowerCase();
  const boundary = param(head['content-type'], 'boundary');
  const name = param(head['content-disposition'], 'filename') ?? param(head['content-type'], 'name');
  if (type.startsWith('multipart/') && boundary && depth < 5) {
    for (const part of body.split(`--${boundary}`).slice(1)) if (!part.startsWith('--')) parseMessage(part.replace(/^\r?\n/, ''), depth + 1, out);
  } else if (name || /attachment/i.test(head['content-disposition'] ?? '')) {
    out.attachments.push({ name: words(name ?? 'attachment'), type: type.split(';')[0]!, size: body.length });
  } else if (type.startsWith('text/plain') && !out.text) out.text = decode(body, head['content-transfer-encoding']).trim();
  return out;
}
