import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { HttpError } from '../../shared/http.ts';
import { isRecord, type Store } from '../../shared/store.ts';
import { PERSONAL_SCOPE, type SecretVault } from '../access/index.ts';

export interface Paired { chatId: string; userId: string; at: string }
interface Pending { codeHash: string; expiresAt: number; tries: number }
interface Saved { paired?: Paired; pending?: Pending; offset?: number; paused?: true }
export interface LinkStatus { hasToken: boolean; paired: boolean; pairingUntil: number | null; paused: boolean }

const FILE = 'approval-telegram.json';
const TOKEN_REF = 'approval-channel.telegram';
const TOKEN_SHAPE = /^\d{3,}:[A-Za-z0-9_-]{20,}$/;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const sha = (v: string) => createHash('sha256').update(v).digest();

export interface LinkSettings { pairMs: number; pairTries: number }

// Which one Telegram account may answer: the bot token sits in the vault, the chat and user are recorded only by a one-time code.
export class TelegramLink {
  private readonly store: Store;
  private readonly vault: SecretVault;
  private readonly s: LinkSettings;
  private readonly now: () => number;

  constructor(store: Store, vault: SecretVault, settings: LinkSettings, now: () => number = Date.now) { this.store = store; this.vault = vault; this.s = settings; this.now = now; }

  private read(): Saved { return this.store.readJsonOrAside<Saved>(FILE, {}, isRecord); }
  // The offset and a pause outlive pairing: only the page on this computer lifts a pause.
  private write(s: Saved): void { const { offset, paused } = this.read(); this.store.writeJson(FILE, { ...s, ...(offset ? { offset } : {}), ...(paused ? { paused } : {}) }); }

  // Telegram's update ids belong to one bot, so a new token starts from 0.
  readonly offset = {
    load: (): number => { const n = this.read().offset; return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : 0; },
    save: (next: number): void => { this.store.writeJson(FILE, { ...this.read(), offset: next }); },
  };

  private dropOffset(): void { const { offset: _, ...rest } = this.read(); this.store.writeJson(FILE, rest); }

  active(): boolean { const s = this.status(); return s.hasToken && (s.paired || !!s.pairingUntil); }

  status(): LinkStatus {
    const s = this.read();
    const live = s.pending && s.pending.expiresAt > this.now() ? s.pending.expiresAt : null;
    return { hasToken: this.vault.has(TOKEN_REF, PERSONAL_SCOPE), paired: !!s.paired, pairingUntil: live, paused: s.paused === true };
  }

  paired(): Paired | null { return this.read().paired ?? null; }

  // Paused only from the chat, resumed only from the ERZA page on this computer; unpairing clears it.
  paused(): boolean { return this.read().paused === true; }
  setPaused(on: boolean): void { const { paused: _, ...rest } = this.read(); this.store.writeJson(FILE, on ? { ...rest, paused: true } : rest); }

  parseToken(raw: unknown): string {
    if (typeof raw !== 'string' || !TOKEN_SHAPE.test(raw.trim())) throw new HttpError('token: paste the token BotFather gave you (looks like 123456:ABC...).');
    return raw.trim();
  }

  async setToken(raw: unknown): Promise<void> {
    const token = this.parseToken(raw);
    if (!(await this.vault.available())) throw new HttpError('The secret vault is not available, so the token was not saved.', 503);
    await this.vault.put(TOKEN_REF, token, PERSONAL_SCOPE);
    this.dropOffset();
  }

  // Null on any vault problem: nothing is sent or read without a token.
  async token(): Promise<string | null> {
    try { return await this.vault.resolve(TOKEN_REF, PERSONAL_SCOPE); } catch { return null; }
  }

  startPairing(): { code: string; expiresAt: number } {
    if (!this.vault.has(TOKEN_REF, PERSONAL_SCOPE)) throw new HttpError('Save the bot token first.', 409);
    const s = this.read();
    if (s.paired) throw new HttpError('Telegram is already connected. Disconnect it first to connect another account.', 409);
    const code = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
    const expiresAt = this.now() + this.s.pairMs;
    this.write({ pending: { codeHash: sha(code).toString('base64'), expiresAt, tries: 0 } });
    return { code, expiresAt };
  }

  // One shot per code: a right code pairs once, and too many wrong ones cancel it.
  claim(code: string, chatId: string, userId: string): 'paired' | 'refused' {
    const s = this.read();
    const p = s.pending;
    if (s.paired || !p || p.expiresAt <= this.now()) return 'refused';
    const right = timingSafeEqual(sha(code.trim().toUpperCase()), Buffer.from(p.codeHash, 'base64'));
    if (!right) {
      p.tries += 1;
      this.write(p.tries >= this.s.pairTries ? {} : { pending: p });
      return 'refused';
    }
    this.write({ paired: { chatId, userId, at: new Date(this.now()).toISOString() } });
    return 'paired';
  }

  unpair(): void { this.write({}); }

  forgetToken(): void { this.vault.remove(TOKEN_REF, PERSONAL_SCOPE); this.dropOffset(); }

}
