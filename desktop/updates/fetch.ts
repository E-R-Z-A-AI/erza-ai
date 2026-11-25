import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

export interface FetchLimits { timeoutMs: number; redirects: number; userAgent: string }

// Redirects are followed by hand so every hop is checked: one step down to http and the download stops.
async function open(url: URL, limits: FetchLimits, signal: AbortSignal): Promise<Readable> {
  if (url.protocol === 'file:') return fs.createReadStream(fileURLToPath(url));
  let at = url;
  for (let hop = 0; ; hop++) {
    if (at.protocol !== 'https:') throw new Error(`Refused ${at.origin}: updates come only over https.`);
    const res = await fetch(at, { redirect: 'manual', signal, headers: { 'user-agent': limits.userAgent } });
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get('location');
      await res.body?.cancel();
      if (!next) throw new Error(`${at.host} redirected without an address.`);
      if (hop >= limits.redirects) throw new Error(`More than ${limits.redirects} redirects from ${url.host}.`);
      at = new URL(next, at);
      continue;
    }
    if (!res.ok || !res.body) throw new Error(`${at.host} answered ${res.status}.`);
    return Readable.fromWeb(res.body as import('node:stream/web').ReadableStream);
  }
}

export async function readText(url: URL, limits: FetchLimits, maxBytes: number): Promise<string> {
  const signal = AbortSignal.timeout(limits.timeoutMs);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of await open(url, limits, signal)) {
    size += (chunk as Buffer).length;
    if (size > maxBytes) throw new Error(`${url.href} is larger than ${maxBytes} bytes.`);
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

// Written beside the target and moved in place only when size and SHA-512 match; a mismatch leaves nothing.
export async function download(url: URL, target: string, expect: { sha512: string; size: number }, limits: FetchLimits): Promise<void> {
  const part = `${target}.part`;
  const hash = createHash('sha512');
  let size = 0;
  try {
    const source = await open(url, limits, AbortSignal.timeout(limits.timeoutMs));
    source.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > expect.size) source.destroy(new Error(`The installer is larger than the ${expect.size} bytes the feed names.`));
      hash.update(chunk);
    });
    await pipeline(source, fs.createWriteStream(part));
    if (size !== expect.size) throw new Error(`The installer has ${size} bytes; the feed names ${expect.size}.`);
    const got = hash.digest('base64');
    if (got !== expect.sha512) throw new Error('The installer\'s SHA-512 does not match the update feed; it was deleted and nothing was installed.');
    fs.renameSync(part, target);
  } catch (e) {
    fs.rmSync(part, { force: true });
    throw e;
  }
}
