import fs from 'node:fs';
import type { ModelCategory, ModelSettings } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import type { Meter } from './meter.ts';
import { hostOf, isLocal } from '../../shared/place.ts';
import { redactSecrets } from '../../shared/redact.ts';
import { hideKey } from '../api-providers/index.ts';
import { runCli, type CliJob, type CliResult } from './adapters/cli.ts';
import { authStatus, ModelCallError } from './failure.ts';

export interface ModelFile { path: string; mime: string }

const BASE64 = /^(data:[^,]*,)?[A-Za-z0-9+/]+={0,2}$/;
const DATA_PREFIX = /^data:[^,]*,/;

// Media is binary, where a key pattern could match by chance; base64 of text that holds a key is a way past redaction.
const hidesSecret = (value: string) => redactSecrets(Buffer.from(value.replace(DATA_PREFIX, ''), 'base64').toString('latin1')).redacted > 0;

// Every string in a request body, with keys, tokens and passwords hidden.
export function redactBody(value: unknown): unknown {
  if (typeof value === 'string') return value.length > 256 && BASE64.test(value) ? (hidesSecret(value) ? '••• hidden •••' : value) : redactSecrets(value).text;
  if (Array.isArray(value)) return value.map(redactBody);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactBody(v)]));
  return value;
}

// What an adapter may do: speak HTTP to its one base URL and read the file it was handed, within the limits.
export interface Gateway {
  readonly id: string;
  readonly settings: ModelSettings;
  readonly ocrPrompt: string;
  readonly chat: { temperature: number; maxTokens: number; keepAlive: string | number | null; contextTokens: number };
  read(file: ModelFile, accepts: readonly string[]): Promise<Buffer>;
  blob(file: ModelFile, accepts: readonly string[]): Promise<Blob>;
  json<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T>;
  form<T>(path: string, form: FormData, bytes: number, signal?: AbortSignal): Promise<T>;
  reach(path: string, signal?: AbortSignal): Promise<void>;
  // A signed-in program on this computer, run once with no key, in an empty folder of its own.
  cli(job: CliJob, signal?: AbortSignal): Promise<CliResult>;
}

// key: read when a call is made, from the environment or the key vault; it never leaves this function in an error.
export function createGateway(category: ModelCategory, settings: ModelSettings, config: Config, meter: Meter, key: () => Promise<string | undefined>): Gateway {
  const base = settings.url.replace(/\/+$/, '');
  const host = hostOf(settings.url) ?? settings.url;
  const adapter = settings.adapter ?? 'none';
  const hide = config.modelRedactCloud && !isLocal(settings.url);
  const keepAlive = config.modelChatKeepAlive === '' ? null : /^-?\d+$/.test(config.modelChatKeepAlive) ? Number(config.modelChatKeepAlive) : config.modelChatKeepAlive;

  const send = <T>(path: string, init: RequestInit & { headers?: Record<string, string> }, bytes: number, signal: AbortSignal | undefined, parse: (r: Response) => Promise<T>) =>
    meter.run({ category, adapter, host, bytes, provider: settings.providerId }, async () => {
      const secret = await key();
      try { return await call(path, init, signal, parse, secret); } catch (error) {
        if (secret && error instanceof Error) error.message = hideKey(error.message, secret);
        throw error;
      }
    });

  const call = async <T>(path: string, init: RequestInit & { headers?: Record<string, string> }, signal: AbortSignal | undefined, parse: (r: Response) => Promise<T>, key: string | undefined) => {
    const timeout = AbortSignal.timeout(config.modelTimeoutMs);
    const response = await fetch(`${base}${path}`, {
      ...init,
      headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...init.headers },
      ...(key ? { redirect: 'manual' as const } : {}),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    }).catch((error: Error & { cause?: Error }) => {
      if (timeout.aborted) throw new ModelCallError(`${host} did not answer within ${config.modelTimeoutMs} ms.`, 'timeout');
      if (signal?.aborted || error.name === 'AbortError') throw error;
      throw new ModelCallError(`${host} could not be reached: ${error.cause?.message ?? error.message}`, 'unreachable');
    });
    if (key && response.status >= 300 && response.status < 400) throw new Error(`${host} redirected the request; ERZA does not follow a redirect while a key is attached.`);
    if (!response.ok) {
      const text = (await response.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, config.auditDetailChars);
      throw new ModelCallError(`${host} answered ${response.status}${text ? `: ${text}` : ''}`, authStatus(response.status) ? 'auth' : 'other');
    }
    return parse(response);
  };

  const check = async (file: ModelFile, accepts: readonly string[]) => {
    if (!accepts.includes(file.mime)) throw new Error(`This ${category} service is not set to accept ${file.mime}.`);
    const { size } = await fs.promises.stat(file.path);
    if (size > config.modelMaxFileBytes) throw new Error(`The file is ${size} bytes; model calls are limited to ${config.modelMaxFileBytes}.`);
  };

  return {
    id: `${adapter}:${settings.model}`,
    settings,
    ocrPrompt: config.modelOcrPrompt,
    chat: { temperature: config.modelChatTemperature, maxTokens: config.modelChatMaxTokens, keepAlive, contextTokens: config.modelChatContextTokens },
    async read(file, accepts) { await check(file, accepts); return fs.promises.readFile(file.path); },
    async blob(file, accepts) { await check(file, accepts); return fs.openAsBlob(file.path, { type: file.mime }); },
    json<T>(path: string, body: unknown, signal?: AbortSignal) {
      const text = JSON.stringify(hide ? redactBody(body) : body);
      return send(path, { method: 'POST', body: text, headers: { 'content-type': 'application/json' } }, Buffer.byteLength(text), signal, (r) => r.json() as Promise<T>);
    },
    form<T>(path: string, form: FormData, bytes: number, signal?: AbortSignal) { return send(path, { method: 'POST', body: form }, bytes, signal, (r) => r.json() as Promise<T>); },
    reach(path, signal) { return send(path, { method: 'GET' }, 0, signal, async (r) => { await r.body?.cancel(); }); },
    cli(job, signal) { return meter.run({ category, adapter, host, bytes: Buffer.byteLength(job.input), provider: settings.providerId }, () => runCli(job, config, signal)); },
  };
}
