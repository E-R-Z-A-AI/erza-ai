import type { ProfileLaunch } from './types.ts';

const ready = new Set<string>();

// Ollama loads a model with its own short default context and cuts longer prompts off silently, so a local agent runs on
// a derived model that carries a larger num_ctx. Creating one copies no weights; it is made once, on first use.
export async function ensureOllamaContext(o: NonNullable<ProfileLaunch['ollama']>, timeoutMs: number): Promise<void> {
  const key = `${o.base}|${o.model}`;
  if (ready.has(key)) return;
  const call = (path: string, body: unknown) => fetch(`${o.base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  if (!(await call('/api/show', { model: o.model })).ok) {
    const made = await call('/api/create', { model: o.model, from: o.from, parameters: { num_ctx: o.numCtx }, stream: false });
    if (!made.ok) throw new Error(`Ollama could not prepare ${o.from} with a ${o.numCtx}-token context: ${(await made.text()).slice(0, 300)}`);
  }
  ready.add(key);
}
