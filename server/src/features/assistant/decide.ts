import { ASSISTANT_ROUTES, type AssistantDecision, type AssistantRoute } from '../../../../contracts/api.ts';
import { failureOf, type ChatService, type ModelFailure } from '../models/index.ts';
import { NO_TARGET, ROUTE_TARGETS, type Catalog, type Target } from './catalog.ts';
import { routerMessages, routerSchema } from './prompt.ts';

export interface DecideOptions { threshold: number; timeoutMs: number; maxTokens: number }
// fallback: why the model's own choice was not kept; guess: what it chose, for the clarifying question.
export interface Decided {
  decision: AssistantDecision; target: Target | null; ms: number;
  fallback: 'low-confidence' | 'invalid' | 'failed' | 'unavailable' | null; guess: { route: AssistantRoute; target: Target | null } | null;
  failure?: ModelFailure;
}

interface Raw { route: AssistantRoute; target: string; confidence: number; reason: string }

function parse(reply: string): Raw | null {
  let raw: unknown;
  try { raw = JSON.parse(reply); } catch { return null; }
  const r = raw as Partial<Raw> | null;
  if (!r || typeof r !== 'object' || !ASSISTANT_ROUTES.includes(r.route as AssistantRoute) || typeof r.target !== 'string'
    || typeof r.confidence !== 'number' || !Number.isFinite(r.confidence) || typeof r.reason !== 'string') return null;
  return { route: r.route as AssistantRoute, target: r.target, confidence: Math.min(1, Math.max(0, r.confidence)), reason: r.reason.slice(0, 200) };
}

// The target must be one the server listed, of a kind the route takes; a session with none runs in home().
function resolve(raw: Raw, catalog: Catalog, home: () => Target | null): Target | null | undefined {
  const kinds = ROUTE_TARGETS[raw.route];
  if (!kinds) return null;
  const target = raw.target === NO_TARGET ? null : catalog.targets.get(raw.target);
  if (target === undefined) return undefined;
  if (target === null) return (raw.route === 'session' && home()) || undefined;
  return kinds.includes(target.kind) ? target : undefined;
}

// home: where a session with no project named runs, asked only when one is chosen; by default the open project.
export async function decide(chat: ChatService, text: string, catalog: Catalog, current: Target | null, options: DecideOptions, home: () => Target | null = () => current): Promise<Decided> {
  const started = Date.now();
  let failure = 'other' as ModelFailure;
  const signal = AbortSignal.timeout(options.timeoutMs);
  const reply = await chat.complete(routerMessages(text, catalog, current?.name ?? null), {
    json: routerSchema(catalog), maxTokens: options.maxTokens, signal,
  }).catch((error: unknown) => { failure = failureOf(error, signal); return undefined; });
  const ms = Date.now() - started;
  if (reply === undefined) return { decision: { route: 'answer', confidence: 0, reason: failure === 'timeout' ? 'The Chat model did not answer in time.' : 'The Chat model did not answer.' }, target: null, ms, fallback: 'unavailable', guess: null, failure };
  const raw = parse(reply);
  if (!raw) return { decision: { route: 'answer', confidence: 0, reason: 'The model reply was not a valid decision.' }, target: null, ms, fallback: 'failed', guess: null };
  const target = resolve(raw, catalog, home);
  const decision: AssistantDecision = { route: raw.route, confidence: raw.confidence, reason: raw.reason, ...(target ? { target: target.id } : {}) };
  if (target === undefined) return { decision: { route: 'answer', confidence: raw.confidence, reason: `No usable target for ${raw.route}: ${raw.reason}` }, target: null, ms, fallback: 'invalid', guess: { route: raw.route, target: null } };
  if (raw.route !== 'answer' && raw.confidence < options.threshold) {
    return { decision: { route: 'answer', confidence: raw.confidence, reason: `Unsure (${raw.route}): ${raw.reason}` }, target: null, ms, fallback: 'low-confidence', guess: { route: raw.route, target } };
  }
  return { decision, target, ms, fallback: null, guess: null };
}
