import { createHash, createHmac } from 'node:crypto';

export interface SigV4Key { accessKey: string; secretKey: string; region: string; service: string; now: Date }

const hex = (d: string | Uint8Array) => createHash('sha256').update(d).digest('hex');
const hmac = (k: string | Buffer, d: string) => createHmac('sha256', k).update(d).digest();
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const stamp = (d: Date) => d.toISOString().replace(/[:-]|\.\d{3}/g, '');

// S3 takes the path as sent; every other service encodes each segment twice.
const canonicalPath = (u: URL, service: string) => u.pathname.split('/').map((seg) => { const once = enc(decodeURIComponent(seg)); return service === 's3' ? once : enc(once); }).join('/') || '/';
const canonicalQuery = (u: URL) => [...u.searchParams.entries()].map(([k, v]) => [enc(k), enc(v)] as const).sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('&');

function signature(k: SigV4Key, date: string, canonical: string): { value: string; scope: string } {
  const scope = `${date.slice(0, 8)}/${k.region}/${k.service}/aws4_request`;
  const key = hmac(hmac(hmac(hmac(`AWS4${k.secretKey}`, date.slice(0, 8)), k.region), k.service), 'aws4_request');
  return { value: hmac(key, `AWS4-HMAC-SHA256\n${date}\n${scope}\n${hex(canonical)}`).toString('hex'), scope };
}

// Headers to add to the request: x-amz-date, authorization, and for S3 x-amz-content-sha256. Every header already on the request is signed.
export function signV4(k: SigV4Key, r: { method: string; url: string; headers: Record<string, string>; body: string | Uint8Array | undefined }): Record<string, string> {
  const u = new URL(r.url);
  const date = stamp(k.now);
  const payload = hex(r.body ?? '');
  const added: Record<string, string> = { 'x-amz-date': date, ...(k.service === 's3' ? { 'x-amz-content-sha256': payload } : {}) };
  const all = new Map<string, string>([['host', u.host]]);
  for (const [n, v] of Object.entries({ ...r.headers, ...added })) all.set(n.toLowerCase(), v.trim().replace(/\s+/g, ' '));
  const names = [...all.keys()].sort();
  const canonical = [r.method, canonicalPath(u, k.service), canonicalQuery(u), ...names.map((n) => `${n}:${all.get(n)}`), '', names.join(';'), payload].join('\n');
  const sig = signature(k, date, canonical);
  return { ...added, authorization: `AWS4-HMAC-SHA256 Credential=${k.accessKey}/${sig.scope}, SignedHeaders=${names.join(';')}, Signature=${sig.value}` };
}

export function presignV4(k: SigV4Key, r: { url: string; expiresSeconds: number }): string {
  const u = new URL(r.url);
  const date = stamp(k.now);
  u.searchParams.set('X-Amz-Algorithm', 'AWS4-HMAC-SHA256');
  u.searchParams.set('X-Amz-Credential', `${k.accessKey}/${date.slice(0, 8)}/${k.region}/${k.service}/aws4_request`);
  u.searchParams.set('X-Amz-Date', date);
  u.searchParams.set('X-Amz-Expires', String(r.expiresSeconds));
  u.searchParams.set('X-Amz-SignedHeaders', 'host');
  const canonical = ['GET', canonicalPath(u, k.service), canonicalQuery(u), `host:${u.host}`, '', 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const sig = signature(k, date, canonical);
  u.searchParams.set('X-Amz-Signature', sig.value);
  return u.toString();
}
