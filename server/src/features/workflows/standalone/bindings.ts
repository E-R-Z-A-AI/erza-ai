import fs from 'node:fs';
import path from 'node:path';
import type { Field, RuntimeBindings } from '../engine/port.ts';
import { celLanguage } from '../expression/cel.ts';
import { celLibrary } from '../expression/cel-functions.ts';
import type { RunnerConfig } from './config.ts';
import { egressFetch } from './egress.ts';
import { dynamicBindings, flowBindings, guardSettings, type Embed } from './chat/flow.ts';
import type { BundleLimits } from './chat/limits.ts';
import { interpolate } from './env.ts';
import { normalised, type LoadedPack } from './knowledge/pack.ts';

export interface ProfileEntry { runtime: string; model: string | null; baseUrl: string | null; keyEnv: string | null }

export const profileOf = (root: string, id: string): ProfileEntry => {
  try { return JSON.parse(fs.readFileSync(path.join(root, 'closure', 'profile', `${id}.json`), 'utf8')) as ProfileEntry; } catch { throw new Error(`The export has no profile "${id}".`); }
};

export function onPath(command: string, env: NodeJS.ProcessEnv): boolean {
  const names = process.platform === 'win32' ? [command, ...(env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';').map((x) => command + x)] : [command];
  return (env.PATH ?? '').split(path.delimiter).filter(Boolean).some((dir) => names.some((n) => fs.existsSync(path.join(dir, n))));
}

export interface ChatParts { limits: BundleLimits; pack: LoadedPack | null; onUsage?: (usage: { model: string; inputTokens: number; outputTokens: number }) => void }

// A question is embedded through the OpenAI-compatible /embeddings route of the profile the pack names.
function embedderOf(root: string, pack: LoadedPack | null, env: NodeJS.ProcessEnv, fetch: typeof globalThis.fetch, timeoutMs: number): Embed | null {
  const e = pack?.pack.embedding;
  if (!e) return null;
  return async (text) => {
    const profile = profileOf(root, e.profileId);
    const key = profile.keyEnv ? env[profile.keyEnv] : undefined;
    if (profile.keyEnv && !key) throw new Error(`The key ${profile.keyEnv} is not set.`);
    const res = await fetch(`${(profile.baseUrl ?? '').replace(/\/$/, '')}/embeddings`, {
      method: 'POST', signal: AbortSignal.timeout(timeoutMs),
      headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify({ model: e.modelId, input: text }),
    });
    if (!res.ok) throw new Error(`The embedding endpoint answered ${res.status}.`);
    const vector = ((await res.json()) as { data?: { embedding?: unknown }[] }).data?.[0]?.embedding;
    if (!Array.isArray(vector) || vector.length !== e.dimensions || vector.some((x) => typeof x !== 'number')) throw new Error(`The embedding endpoint did not return ${e.dimensions} numbers.`);
    return normalised(vector as number[]);
  };
}

export function runnerBindings(root: string, config: RunnerConfig, env: NodeJS.ProcessEnv, egressHosts: string[], chat: ChatParts | null = null): RuntimeBindings {
  const fetch = egressFetch(egressHosts);
  return {
    ...(chat ? { flow: flowBindings(chat.limits, chat.pack, embedderOf(root, chat.pack, env, fetch, config.stepTimeoutMs)), dynamic: dynamicBindings(chat.limits), guard: guardSettings(chat.limits) } : {}),
    lang: celLanguage(config.expressionChars, celLibrary(config.expressionLimits)),
    modelPolicy: config.modelPolicy,
    gate: async () => null,
    card: async () => { throw new Error('The runner has no board.'); },
    http: async (req) => {
      const fill = (f: Field): unknown => ('literal' in f ? interpolate(f.literal, env) : f.value);
      const body = req.body ? fill(req.body) : undefined;
      const headers = Object.fromEntries(Object.entries(req.headers).map(([k, f]) => [k, String(fill(f))]));
      if (body !== undefined && typeof body !== 'string' && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) headers['content-type'] = 'application/json';
      const res = await fetch(String(fill(req.url)), { method: req.method, headers, signal: req.signal, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }) });
      const raw = await res.text();
      let parsed: unknown = raw;
      if ((res.headers.get('content-type') ?? '').includes('json')) { try { parsed = JSON.parse(raw); } catch { /* kept as text */ } }
      return { status: res.status, ok: res.ok, headers: Object.fromEntries(res.headers), body: parsed };
    },
    runtime: async (req) => { throw new Error(`Step "${req.nodeId}" needs a harness session, which this runner does not drive yet.`); },
    model: async (req) => {
      const profile = profileOf(root, req.profileId);
      if (!profile.baseUrl || !profile.model) throw new Error(`The profile "${req.profileId}" names no API endpoint and model.`);
      const key = profile.keyEnv ? env[profile.keyEnv] : undefined;
      if (profile.keyEnv && !key) throw new Error(`The key ${profile.keyEnv} is not set.`);
      const res = await fetch(`${profile.baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST', signal: req.signal,
        headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify({ model: profile.model, max_tokens: config.modelMaxTokens, messages: [...(req.system ? [{ role: 'system', content: req.system }] : []), { role: 'user', content: interpolate(req.prompt, env) }] }),
      });
      if (!res.ok) throw Object.assign(new Error(`The model endpoint answered ${res.status}.`), { status: res.status });
      const body = (await res.json()) as { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
      const text = body.choices?.[0]?.message?.content;
      if (typeof text !== 'string') throw new Error('The model endpoint returned no text.');
      const tokens = { inputTokens: body.usage?.prompt_tokens ?? 0, outputTokens: body.usage?.completion_tokens ?? 0 };
      chat?.onUsage?.({ model: profile.model, ...tokens });
      req.emit({ kind: 'token', nodeId: req.nodeId, text });
      return { text, costUsd: null, tokens };
    },
  };
}
