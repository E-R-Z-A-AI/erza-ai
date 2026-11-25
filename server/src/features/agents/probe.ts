import type { AgentProbeResponse } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { hostOf, isLocal } from '../../shared/place.ts';
import { redactSecrets } from '../../shared/redact.ts';

export interface ProbeTarget { baseUrl: string; key: string | undefined }

// Ollama names the context it loaded a model with in /api/ps (its OpenAI-shaped API cannot set or report it); other servers say nothing.
async function loadedContext(baseUrl: string, model: string, timeoutMs: number): Promise<number | undefined> {
  if (!isLocal(baseUrl)) return undefined;
  try {
    const r = await fetch(new URL('/api/ps', baseUrl), { signal: AbortSignal.timeout(timeoutMs), redirect: 'error' });
    if (!r.ok) { await r.body?.cancel(); return undefined; }
    const found = ((await r.json()) as { models?: { name?: unknown; model?: unknown; context_length?: unknown }[] }).models?.find((m) => m.name === model || m.model === model);
    return typeof found?.context_length === 'number' && found.context_length > 0 ? found.context_length : undefined;
  } catch { return undefined; }
}

// Codex talks to a custom provider only through the Responses API (its wire_api "chat" is no longer supported) and does
// all its work through tool calls, so one request with one harmless tool answers both questions at once.
export async function probeTools(target: ProbeTarget, model: string, config: Config): Promise<AgentProbeResponse> {
  const started = Date.now();
  const host = hostOf(target.baseUrl) ?? target.baseUrl;
  const hide = (text: string) => redactSecrets(target.key ? text.split(target.key).join('•••') : text).text;
  const answer = (ok: boolean, detail: string): AgentProbeResponse => ({ ok, detail: hide(detail), ms: Date.now() - started });
  try {
    const response = await fetch(`${target.baseUrl.replace(/\/+$/, '')}/responses`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(target.key ? { authorization: `Bearer ${target.key}` } : {}) },
      body: JSON.stringify({
        model, max_output_tokens: config.agentToolProbeMaxTokens,
        input: 'Call the tool named ping once. Do not answer in text.',
        tools: [{ type: 'function', name: 'ping', description: 'Checks that tools work. Takes no arguments.', parameters: { type: 'object', properties: {}, additionalProperties: false } }],
      }),
      signal: AbortSignal.timeout(config.agentToolProbeTimeoutMs), redirect: 'error',
    });
    if (response.status === 404) { await response.body?.cancel(); return answer(false, `${host} does not offer the Responses API that Codex needs (it answered 404). A newer version of the server may offer it.`); }
    if (!response.ok) {
      const text = (await response.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, config.auditDetailChars);
      return answer(false, `${host} answered ${response.status}${text ? `: ${text}` : ''}`);
    }
    const body = await response.json() as { output?: { type?: unknown; name?: unknown }[] };
    const called = (body.output ?? []).some((o) => o?.type === 'function_call' && o.name === 'ping');
    const context = await loadedContext(target.baseUrl, model, config.agentProbeTimeoutMs);
    return {
      ...(called
        ? answer(true, 'It called a tool when asked, so it can drive an agent. How well it does real work still depends on the model.')
        : answer(false, 'It answered but did not call the tool. An agent works only through tool calls, so this model is unlikely to manage.')),
      ...(context ? { context } : {}),
    };
  } catch (e) {
    const error = e as Error & { cause?: Error };
    return answer(false, error.name === 'TimeoutError' ? `${host} did not answer within ${Math.round(config.agentToolProbeTimeoutMs / 1000)} s.` : `${host} could not be reached: ${error.cause?.message ?? error.message}`);
  }
}
