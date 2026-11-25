import { z } from 'zod';
import type { UsageCounts } from '../../../../contracts/delivery.ts';
import { readCapped } from '../../shared/read-capped.ts';

const count = z.number().int().min(0);
const name = z.string().max(200);
// Counts only: a field the runner does not send, text where a number belongs, or any id would be a data path, so it is refused.
const USAGE = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  release: count,
  conversations: count, messages: count, answered: count, notFound: count, limited: count, failed: count,
  guardRefused: z.record(name, count),
  tokens: z.record(name, z.object({ input: count, output: count }).strict()),
  thumbs: z.object({ up: count, down: count }).strict(),
  latencyP50Ms: z.number().min(0).nullable(),
  latencyP95Ms: z.number().min(0).nullable(),
  evals: z.object({ cases: count, passed: count, ranAt: z.string().datetime() }).strict().optional(),
}).strict();

export interface PullLimits { timeoutMs: number; bytes: number }

export function parseUsage(raw: string): UsageCounts {
  let body: unknown;
  try { body = JSON.parse(raw); } catch { throw new Error('The usage response is not JSON.'); }
  const parsed = USAGE.safeParse(body);
  if (!parsed.success) throw new Error(`The usage response holds something other than counts: ${parsed.error.issues[0]?.path.join('.') || 'its shape'}.`);
  return parsed.data;
}

export async function pullUsage(fetchFn: typeof fetch, url: string, token: string, limits: PullLimits): Promise<UsageCounts> {
  const res = await fetchFn(new URL('/usage', url).href, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' }, signal: AbortSignal.timeout(limits.timeoutMs), redirect: 'manual' });
  if (!res.ok) { await res.body?.cancel().catch(() => {}); throw new Error(res.status === 404 ? 'The deployment answered 404: telemetry is off there, or the usage token is wrong.' : `The deployment answered ${res.status}.`); }
  if (Number(res.headers.get('content-length') ?? 0) > limits.bytes) { await res.body?.cancel().catch(() => {}); throw new Error(`The usage response is larger than ${limits.bytes} bytes (ACC_DELIVERY_USAGE_PULL_BYTES).`); }
  let raw: string;
  try { raw = await readCapped(res.body, limits.bytes, limits.timeoutMs); } catch (e) { throw new Error((e as { status?: number }).status === 413 ? `The usage response is larger than ${limits.bytes} bytes (ACC_DELIVERY_USAGE_PULL_BYTES).` : 'The usage response did not arrive in time.'); }
  return parseUsage(raw);
}

export function costOf(tokens: UsageCounts['tokens'], priceOf: (model: string) => { inPerM: number; outPerM: number } | null): number | null {
  let total = 0;
  for (const [model, t] of Object.entries(tokens)) {
    const p = priceOf(model);
    if (!p) return null;
    total += (t.input * p.inPerM + t.output * p.outPerM) / 1_000_000;
  }
  return Number(total.toFixed(6));
}
