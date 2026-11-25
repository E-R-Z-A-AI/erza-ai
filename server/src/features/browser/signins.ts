import { randomUUID } from 'node:crypto';
import type { BrowserSignInView } from '../../../../contracts/browser.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import type { KeyVault } from '../../shared/vault.ts';
import { checkedName } from './profiles.ts';
import type { SavedRows, SignInRow } from './saved-rows.ts';

export interface SignInDeps { config: Config; rows: SavedRows; vault: KeyVault; audit: Audit; now?: () => Date }
export interface SignInSecret { username: string; password: string }

const keyName = (id: string) => `browser-signin:${id}`;

// Exactly one https origin: no path, no user name in it. A subdomain or a look-alike name is another origin.
export function savedOrigin(raw: unknown): string {
  let url: URL;
  try { url = new URL(String(raw)); } catch { throw new HttpError('origin must be a site address, such as https://example.com.'); }
  if (url.protocol !== 'https:') throw new HttpError('A saved sign-in is only ever typed over https; give an https:// address.');
  if (url.username || url.password || (url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) throw new HttpError('origin is the site alone, such as https://example.com, with no path.');
  return url.origin;
}

// Sign-ins kept for the agent browser: the row names the site, the vault keeps the user name and password.
export class BrowserSignIns {
  private readonly d: SignInDeps;
  private readonly now: () => Date;

  constructor(deps: SignInDeps) { this.d = deps; this.now = deps.now ?? (() => new Date()); }

  private view(r: SignInRow): BrowserSignInView { return { id: r.id, projectId: r.projectId, label: r.label, origin: r.origin, createdAt: r.createdAt, lastUsedAt: r.lastUsedAt }; }

  vaultReady(): Promise<boolean> { return this.d.vault.available(); }

  async list(projectId: string): Promise<BrowserSignInView[]> { return (await this.d.rows.signIns(projectId)).map((r) => this.view(r)); }

  async rows(projectId: string): Promise<SignInRow[]> { return this.d.rows.signIns(projectId); }

  async create(projectId: string, body: Record<string, unknown>): Promise<BrowserSignInView> {
    const c = this.d.config;
    const label = checkedName(body.label, c.browserNameChars, 'sign-in');
    const origin = savedOrigin(body.origin);
    const secret = (v: unknown, name: string) => {
      if (typeof v !== 'string' || !v || v.length > c.browserSecretMaxChars || /[\r\n]/.test(v)) throw new HttpError(`${name} must be 1 to ${c.browserSecretMaxChars} characters on one line.`);
      return v;
    };
    const username = typeof body.username === 'string' && body.username === '' ? '' : secret(body.username, 'username');
    const password = secret(body.password, 'password');
    const mine = await this.d.rows.signIns(projectId);
    if (mine.some((r) => r.label === label)) throw new HttpError(`This project already has a sign-in named ${label}.`, 409);
    if (mine.length >= c.browserSignInsMax) throw new HttpError(`A project keeps at most ${c.browserSignInsMax} saved sign-ins (ACC_BROWSER_SIGNINS_MAX). Delete one first.`, 409);
    if (!(await this.d.vault.available())) throw new HttpError('Saving a sign-in needs Windows data protection, or ACC_VAULT_PASSPHRASE elsewhere.', 503);
    const row: SignInRow = { id: randomUUID(), projectId, label, origin, createdAt: this.now().toISOString(), lastUsedAt: null };
    await this.d.vault.put(keyName(row.id), JSON.stringify({ username, password } satisfies SignInSecret));
    await this.d.rows.addSignIn(row);
    this.d.audit({ actor: 'person', area: 'browser', action: 'browser sign-in saved', projectId, detail: `${row.id} · ${label} · ${origin}`, outcome: 'created' });
    return this.view(row);
  }

  async remove(id: string, projectId: string): Promise<void> {
    const row = (await this.d.rows.signIns(projectId)).find((r) => r.id === id);
    if (!row) throw new HttpError('There is no such saved sign-in in this project.', 404);
    this.d.vault.remove(keyName(id));
    await this.d.rows.removeSignIn(id);
    this.d.audit({ actor: 'person', area: 'browser', action: 'browser sign-in deleted', projectId, detail: `${id} · ${row.label} · ${row.origin}`, outcome: 'removed' });
  }

  // Read only to be typed into the page; never returned by a route or a tool.
  async secret(row: SignInRow): Promise<SignInSecret> {
    const raw = await this.d.vault.get(keyName(row.id));
    if (!raw) throw new HttpError('This sign-in is gone from the vault; save it again.', 409);
    await this.d.rows.usedSignIn(row.id, this.now().toISOString());
    return JSON.parse(raw) as SignInSecret;
  }
}
