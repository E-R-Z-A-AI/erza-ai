import type { Page } from 'playwright-core';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import type { BrowserLog } from './action-log.ts';
import { bytesOf, heldFile, type BrowserFiles } from './downloads.ts';
import { elementFacts, hostOf } from './inspect.ts';
import type { BrowserSessions, LiveBrowser } from './sessions.ts';
import type { BrowserSignIns } from './signins.ts';
import type { Tab } from './tabs.ts';

export interface VaultDeps { config: Config; sessions: BrowserSessions; log: BrowserLog; audit: Audit; signIns: BrowserSignIns | null; files: (projectId: string) => BrowserFiles | null }
type Body = Record<string, unknown>;

const REF = /^[a-z0-9]{1,16}$/i;
const httpsOrigin = (raw: string): string | null => { try { const u = new URL(raw); return u.protocol === 'https:' ? u.origin : null; } catch { return null; } };
const USER_FIELDS = 'input[autocomplete~="username" i]:visible, input[type="email" i]:visible, input[autocomplete="email" i]:visible';
const PASSWORD_FIELDS = 'input[type="password" i]:visible';

// Where Enter in the password field sends the form, as an absolute address ('' when the field sits in no form), and whether it posts.
// The form's default submit button may override the form's own action and method.
export const FORM_TARGET = (el: unknown): { to: string; post: boolean } => {
  type Btn = { type: string; hasAttribute(n: string): boolean; getAttribute(n: string): string | null; formMethod: string };
  const f = (el as { form: { getAttribute(n: string): string | null; method: string; elements: ArrayLike<Btn> } | null; baseURI: string }).form;
  if (!f) return { to: '', post: true };
  const btn = Array.from(f.elements).find((x) => x.type === 'submit' || x.type === 'image');
  const action = btn?.hasAttribute('formaction') ? btn.getAttribute('formaction') : f.getAttribute('action');
  try { return { to: new URL(action ?? '', (el as { baseURI: string }).baseURI).href, post: (btn?.formMethod || f.method) === 'post' }; } catch { return { to: 'invalid', post: false }; }
};

// While a typed sign-in still sits in a field of the page, no picture of it goes to the agent.
// The values are read out and compared here: the secret itself is never handed to a page script.
export const secretsOf = (b: LiveBrowser): string[] => [...b.tabs.values()].flatMap((t) => t.secrets);

export async function holdsSecret(tab: Tab, secrets: string[] = tab.secrets): Promise<boolean> {
  if (!secrets.length) return false;
  const values = await Promise.all(tab.page.frames().map((f) => f.locator('input, textarea').evaluateAll((els) => els.map((e) => String((e as unknown as { value: string }).value ?? ''))).catch(() => null)));
  return values.some((list) => list === null || list.some((v) => secrets.includes(v)));
}

// The two actions that reach the person's own secrets and files. Each one asks the person every time.
export class VaultActions {
  private readonly d: VaultDeps;

  constructor(deps: VaultDeps) { this.d = deps; }

  private async logged(b: LiveBrowser, kind: string, host: string, outcome: string, refused: boolean): Promise<void> {
    await this.d.log.append(b.id, { actor: 'agent', kind, class: refused ? 'refused' : 'sensitive', host: host || null, outcome }).catch(() => {});
    this.d.audit({ actor: 'agent', area: 'browser', action: kind === 'sign-in' ? 'browser sign-in from the vault' : 'browser upload', projectId: b.projectId, ...(b.owner.kind === 'session' ? { sessionId: b.owner.id } : {}), detail: `${b.id} · ${host} · ${outcome}`, outcome: refused ? 'refused' : 'done' });
  }

  private async refuse(b: LiveBrowser, kind: string, host: string, why: string, status = 403): Promise<never> {
    await this.logged(b, kind, host, `refused: ${why}`, true);
    throw new HttpError(`Refused: ${why}`, status);
  }

  // ERZA types the saved user name and password into this exact https origin; the agent gets neither, nor a picture of them.
  async signIn(b: LiveBrowser, tab: Tab, body: Body, stillAgent: () => void): Promise<string> {
    const page = tab.page;
    const host = hostOf(page.url());
    if (!this.d.config.browserVaultSignIn || !this.d.signIns) return this.refuse(b, 'sign-in', host, 'signing in from the vault is switched off in ERZA (ACC_BROWSER_VAULT_SIGNIN); call browser_ask_person so the person signs in');
    if (b.owner.kind !== 'session') return this.refuse(b, 'sign-in', host, 'a saved sign-in is used only when a person is there to approve it');
    const here = httpsOrigin(page.url());
    const rows = await this.d.signIns.rows(b.projectId);
    if (body.signIn === undefined) {
      const names = rows.filter((r) => r.origin === here).map((r) => r.label);
      return names.length ? `Saved sign-ins for this site: ${names.map((n) => JSON.stringify(n)).join(', ')}. Call browser_sign_in with one of them.` : 'No sign-in is saved for this exact site. Call browser_ask_person so the person signs in.';
    }
    const row = rows.find((r) => r.label === body.signIn);
    if (!row) throw new HttpError('There is no saved sign-in with that name in this project.', 404);
    if (here !== row.origin) return this.refuse(b, 'sign-in', host, `the saved sign-in ${JSON.stringify(row.label)} is typed only on ${row.origin}, and this page is ${here ?? 'not on https'}`);
    const user = page.locator(USER_FIELDS).first();
    const password = page.locator(PASSWORD_FIELDS).first();
    const hasUser = (await user.count().catch(() => 0)) > 0;
    const hasPassword = (await password.count().catch(() => 0)) > 0;
    if (!hasUser && !hasPassword) throw new HttpError('This page shows no sign-in field ERZA can fill. Go to the sign-in page first.', 409);
    const allowed = await this.d.sessions.askPerson(b, `Type your saved sign-in ${JSON.stringify(row.label)} into ${row.origin}? ERZA types it and sends the form; the agent never sees it.`, host, 'sign-in').catch((e) => { if (e instanceof HttpError && e.status === 409) throw e; return false; });
    if (!allowed) return this.refuse(b, 'sign-in', host, 'the person did not allow using the saved sign-in');
    stillAgent();
    const sendsTo = async () => {
      const form = hasPassword ? await password.evaluate(FORM_TARGET).catch(() => ({ to: 'invalid', post: false })) : { to: '', post: true };
      if (form.to && httpsOrigin(form.to) !== row.origin) await this.refuse(b, 'sign-in', host, `this sign-in form sends to ${hostOf(form.to) || 'an address ERZA cannot read'}, not to ${row.origin}`, 409);
      if (form.to && !form.post) await this.refuse(b, 'sign-in', host, 'this sign-in form does not send by post, so the password would end up in the address', 409);
    };
    await sendsTo();
    const secret = await this.d.signIns.secret(row);
    const sameSite = () => { if (httpsOrigin(page.url()) !== row.origin) throw new HttpError('The page moved to another site before ERZA typed, so nothing more was typed.', 409); };
    b.filling = true;
    this.d.sessions.changed(b);
    try {
      sameSite();
      if (hasUser && secret.username) { await user.fill(secret.username); if (secret.username.length >= this.d.config.browserSecretMaskMin) tab.secrets.push(secret.username); }
      sameSite();
      if (hasPassword) { await password.fill(secret.password); tab.secrets.push(secret.password); }
      sameSite();
      await sendsTo();
      await (hasPassword ? password : user).press('Enter');
    } catch (e) {
      // Playwright's own message is never passed on: it could carry what was typed.
      if (e instanceof HttpError) throw e;
      throw new HttpError('ERZA could not type into the sign-in fields.', 409);
    } finally {
      b.filling = false;
      this.d.sessions.changed(b);
    }
    b.authority.add(new URL(row.origin).hostname);
    await this.d.log.update(b.id, { authority: [...b.authority] }).catch(() => {});
    await this.logged(b, 'sign-in', host, `typed the saved sign-in ${row.label}`, false);
    await page.waitForLoadState('domcontentloaded', { timeout: this.d.config.browserNavTimeoutMs }).catch(() => {});
    return `ERZA typed the saved sign-in ${JSON.stringify(row.label)} into ${row.origin} and sent it. Acting on this site now asks the person. Take a new snapshot to see where it landed.`;
  }

  // A file this browser downloaded goes into a file field, after the person agrees; never a path, never another file.
  async upload(b: LiveBrowser, tab: Tab, body: Body, stillAgent: () => void): Promise<string> {
    const page: Page = tab.page;
    const host = hostOf(page.url());
    const files = this.d.files(b.projectId);
    if (!files) return this.refuse(b, 'upload', host, 'the file store is off, so there is nothing to upload');
    if (b.owner.kind !== 'session') return this.refuse(b, 'upload', host, 'an upload is made only when a person is there to approve it');
    const ref = heldFile(b, body.fileId);
    if (typeof body.ref !== 'string' || !REF.test(body.ref)) throw new HttpError('ref must be an element reference from browser_snapshot, such as e12.');
    const target = page.getByRef(body.ref);
    if (await target.count().catch(() => 0) === 0) throw new HttpError(`There is no element ${body.ref} on the page now; take a new snapshot.`, 409);
    const facts = await elementFacts(target, tab.fills);
    if (facts?.type !== 'file') return this.refuse(b, 'upload', host, 'that element is not a file field', 422);
    const where = facts.frameHost || host;
    const allowed = await this.d.sessions.askPerson(b, `Upload the file ${JSON.stringify(ref.name)} (${ref.mime}, ${ref.size} bytes) to ${where}?`, where, 'upload').catch((e) => { if (e instanceof HttpError && e.status === 409) throw e; return false; });
    if (!allowed) return this.refuse(b, 'upload', where, 'the person did not allow the upload');
    const buffer = await bytesOf(files, ref, this.d.config.browserDownloadMaxBytes);
    stillAgent();
    await target.setInputFiles({ name: ref.name, mimeType: ref.mime, buffer }, { timeout: this.d.config.browserActionTimeoutMs });
    await this.logged(b, 'upload', where, `uploaded file ${ref.fileId}`, false);
    return `Put ${JSON.stringify(ref.name)} into the file field on ${where}. Nothing was sent yet unless the page sends it by itself.`;
  }
}
