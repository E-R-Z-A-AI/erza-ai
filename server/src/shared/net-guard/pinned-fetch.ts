import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { pipeline, Readable } from 'node:stream';
import zlib from 'node:zlib';
import type { NetGuard } from './guard.ts';

const NO_BODY = new Set([101, 204, 205, 304]);

const ENCODED = /^(x-gzip|gzip|deflate|br)$/i;

function decoded(res: http.IncomingMessage): Readable {
  const enc = String(res.headers['content-encoding'] ?? '').toLowerCase();
  const inflater = enc === 'gzip' || enc === 'x-gzip' ? zlib.createGunzip() : enc === 'deflate' ? zlib.createInflate() : enc === 'br' ? zlib.createBrotliDecompress() : null;
  return inflater ? pipeline(res, inflater, () => {}) : res;
}

// The connection goes to the address the guard checked; Host and TLS server name stay the original name. Redirects are returned.
export function guardedFetch(guard: NetGuard): typeof fetch {
  return async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const { host, address } = await guard.pin(url);
    const headers = new Headers(init?.headers);
    const body = init?.body instanceof URLSearchParams ? init.body.toString() : init?.body;
    if (init?.body instanceof URLSearchParams && !headers.has('content-type')) headers.set('content-type', 'application/x-www-form-urlencoded;charset=UTF-8');
    if (body !== undefined && body !== null && typeof body !== 'string' && !(body instanceof Uint8Array)) throw new Error('A request body must be text or bytes.');
    if (!headers.has('accept-encoding')) headers.set('accept-encoding', 'gzip, deflate, br');
    headers.set('host', url.host);
    const send = url.protocol === 'https:' ? https.request : http.request;
    return new Promise<Response>((resolve, reject) => {
      const req = send({
        host: address, port: url.port || undefined, path: `${url.pathname}${url.search}`, method: init?.method ?? 'GET',
        headers: Object.fromEntries(headers), servername: isIP(host) ? undefined : host, ...(init?.signal ? { signal: init.signal } : {}),
      }, (res) => {
        const out = new Headers();
        const encoded = ENCODED.test(String(res.headers['content-encoding'] ?? ''));
        for (let i = 0; i < res.rawHeaders.length; i += 2) {
          const name = res.rawHeaders[i]!.toLowerCase();
          if (encoded && (name === 'content-encoding' || name === 'content-length')) continue;
          out.append(res.rawHeaders[i]!, res.rawHeaders[i + 1]!);
        }
        const status = res.statusCode ?? 502;
        resolve(new Response(NO_BODY.has(status) ? null : (Readable.toWeb(decoded(res)) as unknown as ReadableStream), { status, statusText: res.statusMessage ?? '', headers: out }));
      });
      req.on('error', (cause) => reject(init?.signal?.aborted ? init.signal.reason : new TypeError('fetch failed', { cause })));
      req.end(body as string | Uint8Array | undefined);
    });
  };
}
