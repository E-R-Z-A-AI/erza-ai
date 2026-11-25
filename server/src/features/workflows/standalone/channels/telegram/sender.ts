import { TelegramError, type TelegramApi } from '../../../../../shared/telegram-api.ts';
import type { TelegramConfig } from '../../config.ts';

// A chat action shows for five seconds at most, so it is renewed before then.
const TYPING_RENEW_MS = 4_000;
const RETRIES = 3;

export interface Button { text: string; callback_data: string }

// Splits by paragraph under the part size; a paragraph longer than a part is cut.
export function parts(text: string, size: number, max: number): string[] {
  const out: string[] = [];
  let cur = '';
  for (const para of text.split(/\n{2,}/)) {
    for (let p = para; p.length; p = p.slice(size)) {
      const piece = p.slice(0, size);
      if (cur && cur.length + 2 + piece.length > size) { out.push(cur); cur = ''; }
      cur = cur ? `${cur}\n\n${piece}` : piece;
    }
  }
  if (cur) out.push(cur);
  if (out.length > max) { out.length = max; out[max - 1] = `${out[max - 1]!.slice(0, size - 1)}…`; }
  return out;
}

// Plain text only, previews off, one message per chat per gap, and a 429 waits what the service asks.
export class Sender {
  private readonly api: TelegramApi;
  private readonly c: TelegramConfig;
  private readonly next = new Map<number, number>();

  constructor(api: TelegramApi, config: TelegramConfig) { this.api = api; this.c = config; }

  private async paced(chatId: number): Promise<void> {
    const now = Date.now();
    const at = this.next.get(chatId) ?? 0;
    this.next.set(chatId, Math.max(now, at) + this.c.chatGapMs);
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
  }

  async call<T>(method: string, body: Record<string, unknown>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try { return await this.api.call<T>(method, body); } catch (e) {
        if (!(e instanceof TelegramError) || e.status !== 429 || attempt >= RETRIES) throw e;
        await new Promise((r) => setTimeout(r, e.retryAfterMs ?? this.c.pollPauseMs));
      }
    }
  }

  async send(chatId: number, text: string, opts: { buttons?: Button[]; replyTo?: number } = {}): Promise<number[]> {
    const ids: number[] = [];
    const list = parts(text, this.c.partChars, this.c.maxParts);
    for (const [i, part] of list.entries()) {
      await this.paced(chatId);
      const last = i === list.length - 1;
      const sent = await this.call<{ message_id: number }>('sendMessage', {
        chat_id: chatId, text: part, link_preview_options: { is_disabled: true },
        ...(opts.replyTo && i === 0 ? { reply_parameters: { message_id: opts.replyTo, allow_sending_without_reply: true } } : {}),
        ...(last && opts.buttons ? { reply_markup: { inline_keyboard: [opts.buttons] } } : {}),
      });
      ids.push(sent.message_id);
    }
    return ids;
  }

  // Shows "typing" until the work ends; a failed action never stops the answer.
  async typing<T>(chatId: number, work: Promise<T>): Promise<T> {
    const act = () => { void this.api.call('sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {}); };
    act();
    const timer = setInterval(act, TYPING_RENEW_MS);
    try { return await work; } finally { clearInterval(timer); }
  }
}
