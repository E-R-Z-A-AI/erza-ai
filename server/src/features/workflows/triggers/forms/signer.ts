import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const same = (a: string, b: string) => { const x = Buffer.from(a); const y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

// The form key lives in the vault outside any workflow's scope; it is made on first use and never shown.
export function formKey(vault: { resolve(): Promise<string | null>; put(value: string): Promise<void> }): () => Promise<string> {
  let held: Promise<string> | null = null;
  return () => {
    held ??= (async () => {
      const found = await vault.resolve();
      if (found) return found;
      const made = randomBytes(32).toString('hex');
      await vault.put(made);
      return made;
    })().catch((e: unknown) => { held = null; throw e; });
    return held;
  };
}

// CSRF tokens bind a page to its form and expire; page capabilities bind a later page to one open wait of one run.
export class FormSigner {
  private readonly key: () => Promise<string>;
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(key: () => Promise<string>, ttlMs: number, now: () => number = Date.now) { this.key = key; this.ttlMs = ttlMs; this.now = now; }

  private async mac(text: string): Promise<string> { return createHmac('sha256', await this.key()).update(text).digest('base64url'); }

  async csrf(owner: string, nodeId: string): Promise<string> {
    const nonce = randomBytes(16).toString('base64url');
    const expiry = this.now() + this.ttlMs;
    return `${nonce}.${expiry}.${await this.mac(`csrf|${owner}|${nodeId}|${nonce}|${expiry}`)}`;
  }

  // The nonce when the token is this page's own and not expired; null otherwise.
  async checkCsrf(token: string | null, owner: string, nodeId: string): Promise<string | null> {
    const [nonce, expiry, mac, extra] = (token ?? '').split('.');
    if (!nonce || !expiry || !mac || extra !== undefined || !/^\d{1,15}$/.test(expiry) || Number(expiry) < this.now()) return null;
    return same(mac, await this.mac(`csrf|${owner}|${nodeId}|${nonce}|${expiry}`)) ? nonce : null;
  }

  capability(runId: string, nodeId: string, interruptId: string): Promise<string> { return this.mac(`page|${runId}|${nodeId}|${interruptId}`); }

  async checkCapability(t: string | null, runId: string, nodeId: string, interruptId: string): Promise<boolean> {
    return !!t && same(t, await this.capability(runId, nodeId, interruptId));
  }
}
