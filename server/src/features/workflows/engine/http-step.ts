import { readTruncated } from '../../../shared/read-capped.ts';
import type { Policy } from '../../access/index.ts';
import { hostOf, isMetadataHost } from '../../../shared/place.ts';
import type { FileBindings, HttpStepRequest, RuntimeBindings, StepRequest } from './port.ts';
import { SecretUse, type SecretLookup } from './secret-use.ts';

export interface HttpStepDeps {
  secret: (name: string, req: StepRequest) => ReturnType<SecretLookup>;
  policy: (req: StepRequest) => Promise<Policy>;
  timeoutMs: number;
  maxTimeoutMs: number;
  responseChars: number;
  fetchFn: typeof fetch;
  // The fetch for one request, when its project decides which private hosts it reaches.
  fetchFor?: (req: StepRequest) => typeof fetch;
  // Present only while ACC_WORKFLOW_FILES is on: what save and upload go through.
  files?: Pick<FileBindings, 'put' | 'open' | 'stat'>;
  maxFileBytes?: number;
}

const nameFrom = (disposition: string | null, url: string): string => {
  const star = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(disposition ?? '')?.[1];
  if (star) { try { return decodeURIComponent(star); } catch { /* fall through */ } }
  return /filename\s*=\s*"?([^";]+)"?/i.exec(disposition ?? '')?.[1] ?? (decodeURIComponent(new URL(url).pathname.split('/').pop() || '') || 'download');
};

// The answer streams into the file store; past the cap the stream errors, so nothing over it is kept.
function capped(body: ReadableStream<Uint8Array>, max: number): ReadableStream<Uint8Array> {
  let seen = 0;
  return body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ transform(chunk, out) { seen += chunk.length; if (seen > max) out.error(new Error(`The download is larger than ${max} bytes.`)); else out.enqueue(chunk); } }));
}

async function uploadBody(files: NonNullable<HttpStepDeps['files']>, req: HttpStepRequest, headers: Record<string, string>): Promise<BodyInit> {
  const up = req.upload!;
  const stat = await files.stat(req.scope, up.file.fileId);
  const bytes = new Uint8Array(await new Response(await files.open(req.scope, up.file.fileId)).arrayBuffer());
  if (up.as === 'raw') { if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) headers['content-type'] = stat.mime; return bytes; }
  const form = new FormData();
  form.append(up.field ?? 'file', new Blob([bytes], { type: stat.mime }), stat.name);
  return form;
}

const matches = (host: string, rule: string) => { const r = rule.toLowerCase(); return host === r || host.endsWith(`.${r}`); };

export function egressRefusal(url: string, policy: Policy, never = 'a workflow never calls it'): string | null {
  const host = hostOf(url)?.replace(/\.+$/, '');
  if (!host) return 'The address is not a valid URL.';
  if (isMetadataHost(url)) return host === '0.0.0.0' ? `0.0.0.0 is the unspecified address, which means this computer; ${never}.` : `${host} is a cloud metadata or link-local address; ${never}.`;
  if (policy.egressHosts.deny.some((r) => matches(host, r))) return `Policy denies ${host}.`;
  const allow = policy.egressHosts.allow;
  if (allow && !allow.some((r) => matches(host, r))) return `Policy allows only ${allow.join(', ') || 'no host'}; ${host} is not among them.`;
  return null;
}

// Secrets are read from the vault here, at the call, and never leave this function: what it returns and throws is scrubbed of them.
export function httpStep(d: HttpStepDeps): NonNullable<RuntimeBindings['http']> {
  return async (req) => {
    const use = new SecretUse((name) => d.secret(name, req));
    try {
      const url = String(await use.field(req.url));
      if (!/^https?:\/\//i.test(url)) throw new Error('The address must start with http:// or https://.');
      const refusal = egressRefusal(url, await d.policy(req));
      if (refusal) throw new Error(refusal);
      const headers: Record<string, string> = {};
      for (const [k, f] of Object.entries(req.headers)) headers[k] = String(await use.field(f));
      if ((req.save || req.upload) && !d.files) throw new Error('Files are not available here.');
      let body: BodyInit | undefined;
      if (req.upload) body = await uploadBody(d.files!, req, headers);
      else if (req.body) {
        const b = await use.field(req.body);
        body = typeof b === 'string' ? b : JSON.stringify(b);
        if (typeof b !== 'string' && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) headers['content-type'] = 'application/json';
      }
      const own = new AbortController();
      const limit = Math.min(req.timeoutMs ?? d.timeoutMs, d.maxTimeoutMs);
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; own.abort(); }, limit);
      const stop = () => own.abort();
      req.signal.addEventListener('abort', stop);
      try {
        // A redirect is returned, not followed: the headers carry secrets meant for this host only.
        const res = await (d.fetchFor?.(req) ?? d.fetchFn)(url, { method: req.method, headers, ...(body === undefined ? {} : { body }), redirect: 'manual', signal: own.signal });
        if (req.save) {
          const max = Math.min(req.save.maxBytes ?? Infinity, d.maxFileBytes ?? Infinity);
          if (Number(res.headers.get('content-length') ?? 0) > max) { await res.body?.cancel().catch(() => {}); throw new Error(`The download is larger than ${max} bytes.`); }
          const file = await d.files!.put(req.scope, req.save.name ?? nameFrom(res.headers.get('content-disposition'), url), res.headers.get('content-type') ?? '', capped(res.body ?? new Response('').body!, max), { source: 'download', runId: req.runId, nodeId: req.nodeId });
          return use.hideDeep({ status: res.status, ok: res.ok, headers: Object.fromEntries(res.headers), body: file });
        }
        const raw = await readTruncated(res.body, d.responseChars, limit);
        let parsed: unknown = raw;
        if ((res.headers.get('content-type') ?? '').includes('json')) { try { parsed = JSON.parse(raw); } catch { /* kept as text */ } }
        return use.hideDeep({ status: res.status, ok: res.ok, headers: Object.fromEntries(res.headers), body: parsed });
      } catch (e) {
        if (timedOut) throw new Error(`The server did not answer within ${limit} ms.`);
        // Node's fetch says only "fetch failed"; the reason (refused, unknown host...) is on its cause.
        const cause = (e as { cause?: { code?: string; message?: string } }).cause;
        if (!req.signal.aborted && cause) throw new Error(`Could not reach ${new URL(url).host}: ${cause.code ?? cause.message ?? 'no answer'}.`);
        throw e;
      } finally { clearTimeout(timer); req.signal.removeEventListener('abort', stop); }
    } catch (e) {
      throw new Error(use.hide(e instanceof Error ? e.message : String(e)));
    }
  };
}
