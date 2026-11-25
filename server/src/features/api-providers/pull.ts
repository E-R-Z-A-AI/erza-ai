import type { ModelPull, ProviderDefinition } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { isLocal } from '../../shared/place.ts';

// An Ollama library name (qwen3, qwen3:8b, library/qwen3:8b) or a Hugging Face GGUF repository (hf.co/user/repo[:quant]).
const LIBRARY_NAME = /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)?(:[A-Za-z0-9][A-Za-z0-9._-]*)?$/;
const HF_NAME = /^(hf\.co|huggingface\.co)\/[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*(:[A-Za-z0-9][A-Za-z0-9._-]*)?$/;

export function validPullName(raw: unknown, config: Config): string {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!name || name.length > config.modelFieldChars || name.includes('..') || !(/^(hf\.co|huggingface\.co)\//.test(name) ? HF_NAME : LIBRARY_NAME).test(name)) {
    throw new HttpError('Give a model name as Ollama lists it, such as qwen3:8b, or a Hugging Face repository as hf.co/user/repository.');
  }
  return name;
}

const sizeText = (n: number) => (n ? `${(n / 1e9).toFixed(2)} GB` : 'size not reported');

// One download at a time, through Ollama's own POST /api/pull, which streams one JSON line per step
// (docs.ollama.com/api/pull): status, and digest, total and completed while a part downloads.
export class ModelPuller {
  private readonly config: Config;
  private readonly audit: Audit;
  private current: (ModelPull & { abort: AbortController }) | null = null;
  done: (providerId: string) => void = () => {};

  constructor(config: Config, audit: Audit) {
    this.config = config;
    this.audit = audit;
  }

  state(): ModelPull | null {
    if (!this.current) return null;
    const { abort: _, ...pull } = this.current;
    return pull;
  }

  start(p: ProviderDefinition, rawName: unknown): ModelPull {
    if (p.protocol !== 'ollama') throw new HttpError(`${p.label} is not an Ollama server; only Ollama downloads models for ERZA.`, 409);
    if (!isLocal(p.baseUrl)) throw new HttpError(`${p.label} is not on this computer; ERZA downloads models only into an Ollama on this computer.`, 409);
    const name = validPullName(rawName, this.config);
    if (this.current?.state === 'running') throw new HttpError(`${this.current.name} is still downloading; wait for it or cancel it first.`, 409);
    this.current = { providerId: p.id, name, state: 'running', phase: 'Starting', completed: 0, total: 0, error: null, startedAt: new Date().toISOString(), abort: new AbortController() };
    void this.run(p, this.current);
    return this.state()!;
  }

  cancel(): ModelPull | null {
    if (this.current?.state === 'running') {
      this.current.abort.abort();
      this.current.state = 'cancelled';
    }
    return this.state();
  }

  private async run(p: ProviderDefinition, pull: ModelPull & { abort: AbortController }): Promise<void> {
    const layers = new Map<string, { total: number; completed: number }>();
    let idle: NodeJS.Timeout | undefined;
    const touch = () => { clearTimeout(idle); idle = setTimeout(() => pull.abort.abort(new Error('stalled')), this.config.modelPullIdleMs); };
    const line = (raw: string) => {
      if (!raw.trim()) return;
      const step = JSON.parse(raw) as { status?: unknown; digest?: unknown; total?: unknown; completed?: unknown; error?: unknown };
      if (typeof step.error === 'string') throw new Error(step.error);
      if (typeof step.status === 'string') pull.phase = step.status;
      if (typeof step.digest === 'string' && typeof step.total === 'number') {
        layers.set(step.digest, { total: step.total, completed: typeof step.completed === 'number' ? step.completed : layers.get(step.digest)?.completed ?? 0 });
        pull.total = [...layers.values()].reduce((n, l) => n + l.total, 0);
        pull.completed = [...layers.values()].reduce((n, l) => n + l.completed, 0);
      }
      if (step.status === 'success') pull.state = 'done';
    };
    try {
      touch();
      const response = await fetch(`${p.baseUrl.replace(/\/+$/, '')}/api/pull`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: pull.name, stream: true }), signal: pull.abort.signal,
      });
      if (!response.ok || !response.body) {
        const text = (await response.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, this.config.auditDetailChars);
        throw new Error(`Ollama answered ${response.status}${text ? `: ${text}` : ''}`);
      }
      const decoder = new TextDecoder();
      let rest = '';
      for await (const chunk of response.body) {
        touch();
        rest += decoder.decode(chunk, { stream: true });
        const lines = rest.split('\n');
        rest = lines.pop() ?? '';
        lines.forEach(line);
      }
      line(rest);
      if (pull.state !== 'done') throw new Error('Ollama ended the download without saying it succeeded.');
    } catch (e) {
      const reason = pull.abort.signal.reason as Error | undefined;
      if (pull.abort.signal.aborted && reason?.message !== 'stalled') pull.state = 'cancelled';
      else {
        pull.state = 'failed';
        pull.error = reason?.message === 'stalled' ? `No progress for ${Math.round(this.config.modelPullIdleMs / 1000)} s, so the download was stopped.` : (e as Error).message;
      }
    } finally {
      clearTimeout(idle);
      // The name and size only: nothing else of the download is recorded.
      this.audit({ actor: 'person', area: 'providers', action: 'model download', detail: `${pull.name} (${sizeText(pull.total)}) into ${p.label}`, outcome: pull.state });
      if (pull.state === 'done') this.done(p.id);
    }
  }
}
