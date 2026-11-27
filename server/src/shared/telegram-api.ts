export interface TelegramUpdate {
  update_id: number;
  message?: { message_id: number; date: number; text?: string;
    chat: { id: number; type: 'private' | 'group' | 'supergroup' | 'channel' };
    from?: { id: number; is_bot?: boolean; first_name?: string };
    reply_to_message?: { message_id: number } };
  callback_query?: { id: string; data?: string; from: { id: number; first_name?: string }; message?: { message_id: number; chat: { id: number } } };
}

export class TelegramError extends Error {
  readonly status: number;
  readonly retryAfterMs: number | null;
  constructor(message: string, status: number, retryAfterMs: number | null) { super(message); this.status = status; this.retryAfterMs = retryAfterMs; }
}

export interface TelegramApiSettings { baseUrl: string; timeoutMs: number }

// The Bot API over the guarded fetch. The token is in every URL, so no error or log line ever carries one.
export class TelegramApi {
  private readonly token: () => Promise<string | null>;
  private readonly fetchFn: typeof fetch;
  private readonly s: TelegramApiSettings;

  constructor(token: () => Promise<string | null>, fetchFn: typeof fetch, settings: TelegramApiSettings) { this.token = token; this.fetchFn = fetchFn; this.s = settings; }

  async call<T>(method: string, body: Record<string, unknown>, extraMs = 0, candidate?: string, signal?: AbortSignal): Promise<T> {
    const token = candidate ?? (await this.token());
    if (!token) throw new Error(`Telegram ${method}: no bot token.`);
    const res = await this.fetchFn(`${this.s.baseUrl}/bot${token}/${method}`, {
      method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(this.s.timeoutMs + extraMs)]) : AbortSignal.timeout(this.s.timeoutMs + extraMs),
    });
    const json = (await res.json().catch(() => null)) as { ok?: boolean; result?: T; description?: string; parameters?: { retry_after?: number } } | null;
    if (!res.ok || !json?.ok) throw new TelegramError(`Telegram ${method} failed (${res.status}${json?.description ? `: ${json.description}` : ''}).`, res.status, typeof json?.parameters?.retry_after === 'number' ? json.parameters.retry_after * 1000 : null);
    return json.result as T;
  }

  updates(offset: number, seconds: number, signal?: AbortSignal): Promise<TelegramUpdate[]> {
    return this.call('getUpdates', { offset, timeout: seconds, allowed_updates: ['message', 'callback_query'] }, seconds * 1000, undefined, signal);
  }
}
